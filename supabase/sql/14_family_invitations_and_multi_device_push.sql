-- =============================================================================
-- CareFam — Migration 14: Family Invitations & Multi-Device Push Tokens
-- Berkas: supabase/sql/14_family_invitations_and_multi_device_push.sql
-- Sifat: Idempotent & Non-Destructive (mempertahankan data & tabel lama)
-- =============================================================================

-- =============================================================================
-- BAGIAN 0: IZINKAN birth_date NULL UNTUK ANGGOTA AKUN TERHUBUNG (TANPA HARDCODE)
-- =============================================================================

ALTER TABLE public.family_members
    ALTER COLUMN birth_date DROP NOT NULL;

ALTER TABLE public.family_members
    DROP CONSTRAINT IF EXISTS chk_family_members_birth_date_past;
ALTER TABLE public.family_members
    ADD CONSTRAINT chk_family_members_birth_date_past
    CHECK (birth_date IS NULL OR birth_date >= '1900-01-01');

CREATE OR REPLACE FUNCTION public.validate_family_member_birth_date()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.birth_date IS NOT NULL AND NEW.birth_date > CURRENT_DATE THEN
        RAISE EXCEPTION 'Pelanggaran Validasi: birth_date (%) tidak boleh berada di masa depan.', NEW.birth_date;
    END IF;
    RETURN NEW;
END;
$$;

-- =============================================================================
-- BAGIAN 1: TABEL & RPC UNDANGAN BERGABUNG GRUP KELUARGA
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.family_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id UUID NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
    family_member_id UUID REFERENCES public.family_members(id) ON DELETE SET NULL,
    invited_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    invited_email VARCHAR(255) NOT NULL CHECK (length(trim(invited_email)) > 0),
    invited_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    invite_code VARCHAR(16) NOT NULL UNIQUE,
    relationship VARCHAR(50) NOT NULL DEFAULT 'Keluarga',
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
    responded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_family_invitations_family
    ON public.family_invitations (family_id, status);
CREATE INDEX IF NOT EXISTS idx_family_invitations_invited_user
    ON public.family_invitations (invited_user_id, status);
CREATE INDEX IF NOT EXISTS idx_family_invitations_invited_email
    ON public.family_invitations (lower(invited_email), status);

DROP TRIGGER IF EXISTS trg_family_invitations_updated_at ON public.family_invitations;
CREATE TRIGGER trg_family_invitations_updated_at
    BEFORE UPDATE ON public.family_invitations
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.family_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "family_invitations_select" ON public.family_invitations;
CREATE POLICY "family_invitations_select"
ON public.family_invitations
FOR SELECT
TO authenticated
USING (
    invited_by = auth.uid()
    OR invited_user_id = auth.uid()
    OR lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    OR public.is_family_member_or_owner(family_id)
    OR public.is_admin()
);

DROP POLICY IF EXISTS "family_invitations_insert" ON public.family_invitations;
CREATE POLICY "family_invitations_insert"
ON public.family_invitations
FOR INSERT
TO authenticated
WITH CHECK (
    invited_by = auth.uid()
    AND public.is_family_member_or_owner(family_id)
);

DROP POLICY IF EXISTS "family_invitations_update" ON public.family_invitations;
CREATE POLICY "family_invitations_update"
ON public.family_invitations
FOR UPDATE
TO authenticated
USING (
    invited_by = auth.uid()
    OR invited_user_id = auth.uid()
    OR lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "family_invitations_delete" ON public.family_invitations;
CREATE POLICY "family_invitations_delete"
ON public.family_invitations
FOR DELETE
TO authenticated
USING (invited_by = auth.uid());

-- RPC: Membuat undangan bergabung ke grup keluarga (bisa menautkan ke profil anggota atau anggota baru)
CREATE OR REPLACE FUNCTION public.create_family_invitation(
    p_invited_email TEXT,
    p_family_member_id UUID DEFAULT NULL,
    p_relationship TEXT DEFAULT 'Keluarga'
)
RETURNS public.family_invitations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_email TEXT;
    v_clean_email TEXT;
    v_family_id UUID;
    v_target_user_id UUID;
    v_code TEXT;
    v_created public.family_invitations;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    v_clean_email := lower(trim(coalesce(p_invited_email, '')));
    IF v_clean_email = '' OR position('@' IN v_clean_email) = 0 THEN
        RAISE EXCEPTION 'Alamat email undangan tidak valid.';
    END IF;

    SELECT lower(email) INTO v_caller_email FROM auth.users WHERE id = v_caller_id;
    IF v_clean_email = v_caller_email THEN
        RAISE EXCEPTION 'Anda tidak dapat mengundang email akun Anda sendiri.';
    END IF;

    -- Tentukan family_id dari family_member jika diberikan, atau keluarga milik pemanggil
    IF p_family_member_id IS NOT NULL THEN
        SELECT fm.family_id INTO v_family_id
        FROM public.family_members fm
        WHERE fm.id = p_family_member_id
          AND public.is_family_member_or_owner(fm.family_id);

        IF v_family_id IS NULL THEN
            RAISE EXCEPTION 'Profil anggota keluarga tidak ditemukan atau tidak berada dalam otorisasi Anda.';
        END IF;
    ELSE
        SELECT f.id INTO v_family_id
        FROM public.families f
        WHERE f.created_by = v_caller_id
        ORDER BY f.created_at ASC
        LIMIT 1;

        IF v_family_id IS NULL THEN
            INSERT INTO public.families (family_name, created_by)
            VALUES ('Keluarga CareFam', v_caller_id)
            RETURNING id INTO v_family_id;
        END IF;
    END IF;

    -- Cari user_id jika email sudah terdaftar di CareFam (opsional; bisa bergabung belakangan via email/kode)
    SELECT au.id INTO v_target_user_id
    FROM auth.users au
    WHERE lower(au.email) = v_clean_email
    LIMIT 1;

    -- Cegah duplikasi undangan pending untuk email yang sama di keluarga ini
    IF EXISTS (
        SELECT 1 FROM public.family_invitations fi
        WHERE fi.family_id = v_family_id
          AND lower(fi.invited_email) = v_clean_email
          AND fi.status = 'pending'
    ) THEN
        RAISE EXCEPTION 'Undangan aktif untuk email tersebut sudah pernah dikirim.';
    END IF;

    v_code := 'CF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

    INSERT INTO public.family_invitations (
        family_id,
        family_member_id,
        invited_by,
        invited_email,
        invited_user_id,
        invite_code,
        relationship,
        status
    ) VALUES (
        v_family_id,
        p_family_member_id,
        v_caller_id,
        v_clean_email,
        v_target_user_id,
        v_code,
        COALESCE(NULLIF(trim(p_relationship), ''), 'Keluarga'),
        'pending'
    )
    RETURNING * INTO v_created;

    RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.create_family_invitation(TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_family_invitation(TEXT, UUID, TEXT) TO authenticated;

-- RPC: Membaca daftar undangan masuk milik pengguna aktif
CREATE OR REPLACE FUNCTION public.get_my_pending_family_invitations()
RETURNS TABLE (
    id UUID,
    family_id UUID,
    family_name VARCHAR,
    family_member_id UUID,
    inviter_name TEXT,
    invited_email VARCHAR,
    invite_code VARCHAR,
    relationship VARCHAR,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_email TEXT;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN;
    END IF;

    SELECT lower(au.email) INTO v_email FROM auth.users au WHERE au.id = v_uid;

    RETURN QUERY
    SELECT
        fi.id,
        fi.family_id,
        f.family_name,
        fi.family_member_id,
        COALESCE(NULLIF(trim(p.full_name), ''), NULLIF(trim(p.callsign), ''), 'Kepala Keluarga')::TEXT AS inviter_name,
        fi.invited_email,
        fi.invite_code,
        fi.relationship,
        fi.created_at
    FROM public.family_invitations fi
    JOIN public.families f ON f.id = fi.family_id
    LEFT JOIN public.profiles p ON p.id = fi.invited_by
    WHERE fi.status = 'pending'
      AND (
          fi.invited_user_id = v_uid
          OR (v_email IS NOT NULL AND lower(fi.invited_email) = v_email)
      )
    ORDER BY fi.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_pending_family_invitations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_pending_family_invitations() TO authenticated;

-- RPC: Menerima atau menolak undangan keluarga (berdasarkan ID undangan atau kode CF-XXXXXX)
CREATE OR REPLACE FUNCTION public.respond_to_family_invitation(
    p_invitation_id UUID DEFAULT NULL,
    p_invite_code TEXT DEFAULT NULL,
    p_accept BOOLEAN DEFAULT TRUE
)
RETURNS public.family_invitations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_email TEXT;
    v_inv public.family_invitations;
    v_profile_name TEXT;
    v_profile_phone TEXT;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    SELECT lower(au.email) INTO v_email FROM auth.users au WHERE au.id = v_uid;

    IF p_invitation_id IS NOT NULL THEN
        SELECT * INTO v_inv
        FROM public.family_invitations
        WHERE id = p_invitation_id
          AND status = 'pending'
          AND (
              invited_user_id = v_uid
              OR (v_email IS NOT NULL AND lower(invited_email) = v_email)
          )
        LIMIT 1;
    ELSIF p_invite_code IS NOT NULL AND length(trim(p_invite_code)) > 0 THEN
        SELECT * INTO v_inv
        FROM public.family_invitations
        WHERE upper(invite_code) = upper(trim(p_invite_code))
          AND status = 'pending'
        LIMIT 1;
    END IF;

    IF v_inv.id IS NULL THEN
        RAISE EXCEPTION 'Undangan keluarga tidak ditemukan atau sudah tidak berlaku.';
    END IF;

    -- Validasi otorisasi ketat: undangan hanya boleh diproses oleh email/akun yang diundang
    IF v_inv.invited_by = v_uid THEN
        RAISE EXCEPTION 'Anda tidak dapat menerima undangan yang Anda buat sendiri.';
    END IF;

    IF v_inv.invited_user_id IS NOT NULL AND v_inv.invited_user_id <> v_uid THEN
        RAISE EXCEPTION 'Undangan ini ditujukan untuk akun CareFam lain.';
    END IF;

    IF v_email IS NULL OR lower(v_inv.invited_email) <> v_email THEN
        RAISE EXCEPTION 'Undangan ini hanya dapat digunakan oleh alamat email yang diundang (%).', v_inv.invited_email;
    END IF;

    IF NOT p_accept THEN
        UPDATE public.family_invitations
        SET status = 'declined',
            invited_user_id = v_uid,
            responded_at = NOW(),
            updated_at = NOW()
        WHERE id = v_inv.id
        RETURNING * INTO v_inv;
        RETURN v_inv;
    END IF;

    SELECT
        COALESCE(NULLIF(trim(full_name), ''), NULLIF(trim(callsign), ''), 'Anggota Keluarga'),
        phone_number
    INTO v_profile_name, v_profile_phone
    FROM public.profiles
    WHERE id = v_uid;

    -- Tautkan ke baris family_members bila sudah dipilih & belum tertaut, atau buat baris baru jika belum ada
    IF v_inv.family_member_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.id = v_inv.family_member_id AND fm.user_id IS NULL
    ) THEN
        UPDATE public.family_members
        SET user_id = v_uid,
            updated_at = NOW()
        WHERE id = v_inv.family_member_id;
    ELSIF NOT EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.family_id = v_inv.family_id AND fm.user_id = v_uid
    ) THEN
        INSERT INTO public.family_members (
            family_id,
            user_id,
            name,
            birth_date,
            relationship,
            emergency_contact
        ) VALUES (
            v_inv.family_id,
            v_uid,
            COALESCE(v_profile_name, 'Anggota Keluarga'),
            NULL,
            COALESCE(v_inv.relationship, 'Keluarga'),
            v_profile_phone
        );
    END IF;

    -- Default persetujuan menerima SOS aktif bagi anggota yang menerima undangan keluarga (bisa diubah kapan saja)
    INSERT INTO public.user_notification_preferences (user_id, sos_notifications_consent)
    VALUES (v_uid, TRUE)
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.family_invitations
    SET status = 'accepted',
        invited_user_id = v_uid,
        responded_at = NOW(),
        updated_at = NOW()
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;

    RETURN v_inv;
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_family_invitation(UUID, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_to_family_invitation(UUID, TEXT, BOOLEAN) TO authenticated;

-- =============================================================================
-- BAGIAN 2: TABEL MULTI-DEVICE EXPO PUSH TOKENS
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.user_push_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    expo_push_token TEXT NOT NULL CHECK (length(trim(expo_push_token)) > 0),
    device_id VARCHAR(120),
    device_name VARCHAR(120),
    platform VARCHAR(20) NOT NULL DEFAULT 'android'
        CHECK (platform IN ('android', 'ios', 'web', 'other')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_user_push_tokens_user_token UNIQUE (user_id, expo_push_token)
);

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_active
    ON public.user_push_tokens (user_id, is_active)
    WHERE is_active = TRUE;

DROP TRIGGER IF EXISTS trg_user_push_tokens_updated_at ON public.user_push_tokens;
CREATE TRIGGER trg_user_push_tokens_updated_at
    BEFORE UPDATE ON public.user_push_tokens
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_push_tokens_own_all" ON public.user_push_tokens;
CREATE POLICY "user_push_tokens_own_all"
ON public.user_push_tokens
FOR ALL
TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

-- Perbarui get_family_sos_recipient_status agar mengenali token multi-perangkat di user_push_tokens
-- maupun token legacy di user_notification_preferences
CREATE OR REPLACE FUNCTION public.get_family_sos_recipient_status(
    p_member_ids UUID[]
)
RETURNS TABLE (
    member_id UUID,
    linked_user_id UUID,
    has_verified_account BOOLEAN,
    has_consent BOOLEAN,
    has_push_token BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        fm.id AS member_id,
        fm.user_id AS linked_user_id,
        (fm.user_id IS NOT NULL AND fm.user_id <> auth.uid()) AS has_verified_account,
        COALESCE(unp.sos_notifications_consent, FALSE) AS has_consent,
        (
            EXISTS (
                SELECT 1
                FROM public.user_push_tokens upt
                WHERE upt.user_id = fm.user_id
                  AND upt.is_active = TRUE
                  AND upt.expo_push_token LIKE 'ExponentPushToken[%'
            )
            OR (
                unp.expo_push_token IS NOT NULL
                AND unp.expo_push_token LIKE 'ExponentPushToken[%'
            )
        ) AS has_push_token
    FROM public.family_members fm
    JOIN public.families f ON f.id = fm.family_id
    LEFT JOIN public.user_notification_preferences unp ON unp.user_id = fm.user_id
    WHERE fm.id = ANY(p_member_ids)
      AND (
          f.created_by = auth.uid()
          OR public.can_access_member_data(fm.id)
      );
END;
$$;

REVOKE ALL ON FUNCTION public.get_family_sos_recipient_status(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_family_sos_recipient_status(UUID[]) TO authenticated;
