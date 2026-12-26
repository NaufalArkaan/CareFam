-- =============================================================================
-- CareFam — Migration 17: Family Invitation Expiry & Pre-Join Preview RPC
-- Berkas: supabase/sql/17_family_invitation_preview_and_expiry.sql
-- Dependensi Wajib: 14_family_invitations_and_multi_device_push.sql,
--                   16_family_group_membership_and_sos_fixes.sql
-- Sifat: Idempotent & Non-Destructive (tidak menghapus data lama)
-- =============================================================================

DO $$
BEGIN
    IF to_regclass('public.family_invitations') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan Migration 14 dan 16 terlebih dahulu.';
    END IF;
END $$;

-- 1. Tambahkan kolom expires_at (default 7 hari sejak undangan dibuat)
ALTER TABLE public.family_invitations
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days');

UPDATE public.family_invitations
SET expires_at = created_at + INTERVAL '7 days'
WHERE expires_at IS NULL;

-- 2. RPC aman untuk melihat pratinjau singkat grup keluarga sebelum konfirmasi bergabung
CREATE OR REPLACE FUNCTION public.preview_family_invitation_by_code(
    p_invite_code TEXT
)
RETURNS TABLE (
    invitation_id UUID,
    family_id UUID,
    family_name VARCHAR,
    inviter_name TEXT,
    invited_email VARCHAR,
    invite_code VARCHAR,
    relationship VARCHAR,
    member_count INTEGER,
    status VARCHAR,
    expires_at TIMESTAMPTZ,
    is_expired BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_email TEXT;
    v_clean_code TEXT;
    v_inv public.family_invitations;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    v_clean_code := upper(trim(coalesce(p_invite_code, '')));
    IF v_clean_code = '' THEN
        RAISE EXCEPTION 'Masukkan kode undangan terlebih dahulu.';
    END IF;

    SELECT lower(au.email) INTO v_email FROM auth.users au WHERE au.id = v_uid;

    SELECT * INTO v_inv
    FROM public.family_invitations fi
    WHERE upper(fi.invite_code) = v_clean_code
    LIMIT 1;

    IF v_inv.id IS NULL THEN
        RAISE EXCEPTION 'Kode undangan tidak ditemukan atau tidak valid.';
    END IF;

    IF v_inv.invited_by = v_uid THEN
        RAISE EXCEPTION 'Anda tidak dapat bergabung menggunakan kode undangan yang Anda buat sendiri.';
    END IF;

    IF v_inv.invited_user_id IS NOT NULL AND v_inv.invited_user_id <> v_uid THEN
        RAISE EXCEPTION 'Kode undangan ini ditujukan untuk akun CareFam lain.';
    END IF;

    IF v_email IS NULL OR lower(v_inv.invited_email) <> v_email THEN
        RAISE EXCEPTION 'Kode undangan ini ditujukan untuk email %.', v_inv.invited_email;
    END IF;

    IF v_inv.status <> 'pending' THEN
        IF v_inv.status = 'accepted' THEN
            RAISE EXCEPTION 'Undangan ini sudah pernah diterima.';
        ELSE
            RAISE EXCEPTION 'Undangan ini sudah dibatalkan atau tidak berlaku.';
        END IF;
    END IF;

    IF v_inv.expires_at < NOW() THEN
        RAISE EXCEPTION 'Kode undangan ini sudah kedaluwarsa. Minta undangan baru kepada pengundang.';
    END IF;

    RETURN QUERY
    SELECT
        v_inv.id AS invitation_id,
        f.id AS family_id,
        f.family_name,
        COALESCE(NULLIF(trim(p.full_name), ''), NULLIF(trim(p.callsign), ''), 'Anggota Keluarga')::TEXT AS inviter_name,
        v_inv.invited_email,
        v_inv.invite_code,
        v_inv.relationship,
        (SELECT COUNT(*)::INTEGER FROM public.family_members fm WHERE fm.family_id = f.id) AS member_count,
        v_inv.status,
        v_inv.expires_at,
        (v_inv.expires_at < NOW()) AS is_expired
    FROM public.families f
    LEFT JOIN public.profiles p ON p.id = v_inv.invited_by
    WHERE f.id = v_inv.family_id;
END;
$$;

REVOKE ALL ON FUNCTION public.preview_family_invitation_by_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_family_invitation_by_code(TEXT) TO authenticated;

-- 3. Perbarui respond_to_family_invitation agar memvalidasi expires_at & mencegah profil ganda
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

    IF v_inv.invited_by = v_uid THEN
        RAISE EXCEPTION 'Anda tidak dapat menerima undangan yang Anda buat sendiri.';
    END IF;

    IF v_inv.invited_user_id IS NOT NULL AND v_inv.invited_user_id <> v_uid THEN
        RAISE EXCEPTION 'Undangan ini ditujukan untuk akun CareFam lain.';
    END IF;

    IF v_email IS NULL OR lower(v_inv.invited_email) <> v_email THEN
        RAISE EXCEPTION 'Undangan ini hanya dapat digunakan oleh alamat email yang diundang (%).', v_inv.invited_email;
    END IF;

    IF v_inv.expires_at < NOW() THEN
        RAISE EXCEPTION 'Kode undangan ini sudah kedaluwarsa. Minta undangan baru kepada pengundang.';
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

    -- Anti-duplikasi profil:
    -- 1) Jika akun sudah tertaut di keluarga ini, perbarui data ringkasnya saja (jangan buat baris baru)
    -- 2) Jika undangan menargetkan profil tanggungan tertentu yang belum tertaut, tautkan user_id ke baris itu
    -- 3) Selain itu buat satu baris anggota baru dengan birth_date NULL
    IF EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.family_id = v_inv.family_id AND fm.user_id = v_uid
    ) THEN
        UPDATE public.family_members
        SET name = COALESCE(NULLIF(trim(v_profile_name), ''), name),
            updated_at = NOW()
        WHERE family_id = v_inv.family_id
          AND user_id = v_uid;
    ELSIF v_inv.family_member_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.id = v_inv.family_member_id
          AND fm.family_id = v_inv.family_id
          AND fm.user_id IS NULL
    ) THEN
        UPDATE public.family_members
        SET user_id = v_uid,
            name = COALESCE(NULLIF(trim(v_profile_name), ''), name),
            updated_at = NOW()
        WHERE id = v_inv.family_member_id;
    ELSE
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
