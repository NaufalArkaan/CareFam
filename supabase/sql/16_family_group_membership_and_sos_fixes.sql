-- =============================================================================
-- CareFam — Migration 16: Family Group Membership Fixes, Auth Delete Trigger Fix,
--           Nullable Birth Date for Linked Accounts, Leave Group RPC, & SOS Dedupe
-- Berkas: supabase/sql/16_family_group_membership_and_sos_fixes.sql
-- Dependensi Wajib: 01, 06, 07, 08, 14 (jalankan sesuai urutan)
-- Sifat: Idempotent & Non-Destructive (tidak menghapus data lama)
-- =============================================================================

-- =============================================================================
-- BAGIAN 0: PRE-FLIGHT CHECK DEPENDENSI MIGRATION SEBELUMNYA
-- =============================================================================
DO $$
BEGIN
    IF to_regclass('public.profiles') IS NULL
       OR to_regclass('public.families') IS NULL
       OR to_regclass('public.family_members') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan 01_carefam_schema.sql terlebih dahulu.';
    END IF;

    IF to_regclass('public.sos_requests') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan 06_admin_sos_monitoring.sql terlebih dahulu.';
    END IF;

    IF to_regclass('public.user_notification_preferences') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan 07_health_reminders_and_preferences.sql terlebih dahulu.';
    END IF;

    IF to_regclass('public.family_invitations') IS NULL
       OR to_regclass('public.user_push_tokens') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan 14_family_invitations_and_multi_device_push.sql terlebih dahulu sebelum Migration 16.';
    END IF;
END $$;

-- =============================================================================
-- BAGIAN 1: IZINKAN birth_date NULL UNTUK AKUN TERHUBUNG (TANPA HARDCODE)
--           & PERBAIKI TRIGGER CASCADE PENGHAPUSAN AKUN DI AUTHENTICATION
-- =============================================================================

-- 1.1 Izinkan birth_date NULL agar akun yang membuat/bergabung grup tidak memakai tanggal lahir palsu/hardcode.
--     Profil tanggungan yang ditambahkan melalui form tetap divalidasi di sisi aplikasi.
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

-- 1.2 Perbaikan Trigger protect_family_members_integrity:
--     Izinkan operasi internal Supabase Auth / SQL Editor (postgres, service_role, supabase_admin,
--     supabase_auth_admin) saat cascade ON DELETE SET NULL ketika akun dihapus dari Authentication > Users.
CREATE OR REPLACE FUNCTION public.protect_family_members_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_is_family_head BOOLEAN;
BEGIN
    -- Izinkan operasi sistem/cascade internal dari Supabase Auth & konsol database
    IF CURRENT_USER IN ('postgres', 'service_role', 'supabase_admin', 'supabase_auth_admin')
       AND auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    -- 1. Dilarang memindahkan anggota ke keluarga lain (family_id bersifat permanen)
    IF NEW.family_id IS DISTINCT FROM OLD.family_id THEN
        RAISE EXCEPTION 'Pelanggaran Integritas: family_id anggota keluarga tidak dapat diubah atau dipindahkan.';
    END IF;

    -- 2. Evaluasi apakah pemanggil adalah kepala keluarga
    SELECT EXISTS (
        SELECT 1 FROM public.families
        WHERE id = OLD.family_id AND created_by = auth.uid()
    ) INTO v_is_family_head;

    -- 3. Anggota tidak boleh menautkan/mengubah user_id akun orang lain tanpa otorisasi
    IF NOT (v_is_family_head OR public.is_admin()) THEN
        IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
            RAISE EXCEPTION 'Pelanggaran Hak Akses: Anggota keluarga biasa dilarang memanipulasi tautan akun user_id.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- 1.3 Perbaikan Trigger validate_emergency_alert_lifecycle:
--     Izinkan cascade ON DELETE SET NULL pada resolved_by / triggered_by_member_id saat akun dihapus
--     dari Authentication > Users oleh supabase_auth_admin / postgres.
CREATE OR REPLACE FUNCTION public.validate_emergency_alert_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_is_authorized BOOLEAN;
BEGIN
    -- Izinkan operasi sistem/cascade internal saat penghapusan akun oleh Supabase Auth
    IF CURRENT_USER IN ('postgres', 'service_role', 'supabase_admin', 'supabase_auth_admin')
       AND auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.triggered_by_member_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.family_members
            WHERE id = NEW.triggered_by_member_id AND family_id = NEW.family_id
        ) THEN
            RAISE EXCEPTION 'Pelanggaran Integritas: triggered_by_member_id (%) tidak terdaftar pada family_id (%).',
                NEW.triggered_by_member_id, NEW.family_id;
        END IF;
    END IF;

    IF NEW.status = 'active' THEN
        IF TG_OP = 'UPDATE' AND OLD.status IN ('resolved', 'cancelled') AND NOT public.is_admin() THEN
            RAISE EXCEPTION 'Pelanggaran Status: Peringatan darurat yang telah selesai tidak dapat diaktifkan kembali.';
        END IF;
        NEW.resolved_at := NULL;
        NEW.resolved_by := NULL;
    ELSIF NEW.status IN ('resolved', 'cancelled') THEN
        SELECT (public.is_family_member_or_owner(NEW.family_id) OR public.is_admin())
        INTO v_is_authorized;

        IF NOT v_is_authorized THEN
            RAISE EXCEPTION 'Pelanggaran Otorisasi: Anda tidak memiliki hak untuk menyelesaikan insiden darurat ini.';
        END IF;

        IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status = 'active') THEN
            NEW.resolved_at := NOW();
            NEW.resolved_by := auth.uid();
        ELSE
            IF NOT public.is_admin() THEN
                NEW.resolved_by := OLD.resolved_by;
                NEW.resolved_at := OLD.resolved_at;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- =============================================================================
-- BAGIAN 2: BACKFILL PROFIL & KEANGGOTAAN PEMBUAT GRUP (NON-DESTRUCTIVE)
-- =============================================================================

-- 2.1 Pastikan setiap auth.users memiliki baris public.profiles agar FK families.created_by
--     tidak pernah gagal dengan error 23503 pada akun lama.
INSERT INTO public.profiles (id, callsign, full_name, role)
SELECT
    au.id,
    COALESCE(
        NULLIF(TRIM(au.raw_user_meta_data->>'callsign'), ''),
        NULLIF(SPLIT_PART(au.email, '@', 1), ''),
        'Keluarga'
    ),
    NULLIF(TRIM(COALESCE(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name')), ''),
    'user'
FROM auth.users au
LEFT JOIN public.profiles p ON p.id = au.id
WHERE p.id IS NULL
ON CONFLICT (id) DO NOTHING;

-- 2.2 Backfill pembuat grup keluarga (families.created_by) sebagai anggota terhubung
--     pada public.family_members (birth_date = NULL, tanpa tanggal lahir hardcode).
INSERT INTO public.family_members (
    family_id,
    user_id,
    name,
    birth_date,
    relationship,
    emergency_contact
)
SELECT
    f.id,
    f.created_by,
    COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.callsign), ''), 'Kepala Keluarga'),
    NULL,
    'Kepala Keluarga',
    p.phone_number
FROM public.families f
JOIN public.profiles p ON p.id = f.created_by
WHERE NOT EXISTS (
    SELECT 1
    FROM public.family_members fm
    WHERE fm.family_id = f.id
      AND fm.user_id = f.created_by
);

-- =============================================================================
-- BAGIAN 3: PERBAIKAN RLS INSERT & UPDATE family_members BERBASIS KEANGGOTAAN
-- =============================================================================
-- Tidak menonaktifkan RLS; mencegah pengguna mengakses/menautkan akun orang lain tanpa undangan.

DROP POLICY IF EXISTS "family_members_insert_owner_or_admin" ON public.family_members;
CREATE POLICY "family_members_insert_owner_or_admin" ON public.family_members
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (
            public.is_family_member_or_owner(family_id)
            AND (user_id IS NULL OR user_id = auth.uid())
        )
        OR public.is_admin()
    );

DROP POLICY IF EXISTS "family_members_update_owner_or_self" ON public.family_members;
CREATE POLICY "family_members_update_owner_or_self" ON public.family_members
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.families f
            WHERE f.id = family_members.family_id AND f.created_by = auth.uid()
        )
        OR user_id = auth.uid()
        OR (user_id IS NULL AND public.is_family_member_or_owner(family_id))
        OR public.is_admin()
    )
    WITH CHECK (
        (
            EXISTS (
                SELECT 1 FROM public.families f
                WHERE f.id = family_members.family_id AND f.created_by = auth.uid()
            )
            AND (user_id IS NULL OR user_id = auth.uid() OR EXISTS (
                SELECT 1 FROM public.family_members existing_fm
                WHERE existing_fm.id = family_members.id
                  AND existing_fm.user_id IS NOT DISTINCT FROM family_members.user_id
            ))
        )
        OR user_id = auth.uid()
        OR (user_id IS NULL AND public.is_family_member_or_owner(family_id))
        OR public.is_admin()
    );

-- =============================================================================
-- BAGIAN 4: RPC PENGELOLAAN GRUP KELUARGA (BUAT/PASTIKAN, LIST, UNDANG, KELUAR)
-- =============================================================================

-- 4.1 Memastikan akun pengguna memiliki profil + grup keluarga + baris keanggotaan dirinya sendiri
--     tanpa tanggal lahir hardcode (birth_date = NULL).
CREATE OR REPLACE FUNCTION public.ensure_my_family_group(
    p_family_name TEXT DEFAULT NULL
)
RETURNS public.families
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_email TEXT;
    v_meta JSONB;
    v_display_name TEXT;
    v_phone TEXT;
    v_family public.families;
    v_clean_name TEXT;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    SELECT au.email, au.raw_user_meta_data
    INTO v_email, v_meta
    FROM auth.users au
    WHERE au.id = v_uid;

    v_display_name := COALESCE(
        NULLIF(TRIM(v_meta->>'full_name'), ''),
        NULLIF(TRIM(v_meta->>'callsign'), ''),
        NULLIF(SPLIT_PART(COALESCE(v_email, ''), '@', 1), ''),
        'Keluarga'
    );

    INSERT INTO public.profiles (id, callsign, full_name, role)
    VALUES (
        v_uid,
        LEFT(SPLIT_PART(v_display_name, ' ', 1), 50),
        LEFT(v_display_name, 100),
        'user'
    )
    ON CONFLICT (id) DO NOTHING;

    SELECT
        COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.callsign), ''), v_display_name),
        p.phone_number
    INTO v_display_name, v_phone
    FROM public.profiles p
    WHERE p.id = v_uid;

    v_clean_name := NULLIF(TRIM(COALESCE(p_family_name, '')), '');

    -- 1. Cek grup yang dibuat sendiri
    SELECT f.* INTO v_family
    FROM public.families f
    WHERE f.created_by = v_uid
    ORDER BY f.created_at ASC
    LIMIT 1;

    -- 2. Jika belum membuat grup sendiri dan tidak sedang memberi nama grup baru secara eksplisit,
    --    gunakan grup tempat pengguna sudah tergabung sebagai anggota tertaut
    IF v_family.id IS NULL AND v_clean_name IS NULL THEN
        SELECT f.* INTO v_family
        FROM public.families f
        JOIN public.family_members fm ON fm.family_id = f.id
        WHERE fm.user_id = v_uid
        ORDER BY fm.created_at ASC
        LIMIT 1;
    END IF;

    -- 3. Jika masih belum punya grup keluarga, buat grup baru
    IF v_family.id IS NULL THEN
        INSERT INTO public.families (family_name, created_by)
        VALUES (
            COALESCE(v_clean_name, 'Keluarga ' || LEFT(SPLIT_PART(v_display_name, ' ', 1), 40)),
            v_uid
        )
        RETURNING * INTO v_family;
    ELSIF v_clean_name IS NOT NULL AND v_family.created_by = v_uid THEN
        UPDATE public.families
        SET family_name = LEFT(v_clean_name, 100),
            updated_at = NOW()
        WHERE id = v_family.id
        RETURNING * INTO v_family;
    END IF;

    -- Pastikan pembuat/anggota memiliki baris keanggotaan terhubung di grup tersebut (birth_date = NULL)
    IF NOT EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.family_id = v_family.id
          AND fm.user_id = v_uid
    ) THEN
        INSERT INTO public.family_members (
            family_id,
            user_id,
            name,
            birth_date,
            relationship,
            emergency_contact
        ) VALUES (
            v_family.id,
            v_uid,
            LEFT(v_display_name, 100),
            NULL,
            CASE WHEN v_family.created_by = v_uid THEN 'Kepala Keluarga' ELSE 'Anggota Keluarga' END,
            v_phone
        );
    END IF;

    -- Pastikan preferensi notifikasi ada (default consent SOS aktif bagi anggota grup keluarga)
    INSERT INTO public.user_notification_preferences (user_id, sos_notifications_consent)
    VALUES (v_uid, TRUE)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN v_family;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_my_family_group(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_my_family_group(TEXT) TO authenticated;

-- 4.2 Mengambil informasi grup keluarga tempat pengguna menjadi kepala keluarga atau anggota terhubung
CREATE OR REPLACE FUNCTION public.get_my_family_groups()
RETURNS TABLE (
    id UUID,
    family_name VARCHAR,
    created_by UUID,
    is_owner BOOLEAN,
    total_members INTEGER,
    linked_accounts INTEGER,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        f.id,
        f.family_name,
        f.created_by,
        (f.created_by = v_uid) AS is_owner,
        (SELECT COUNT(*)::INTEGER FROM public.family_members fm WHERE fm.family_id = f.id) AS total_members,
        (SELECT COUNT(*)::INTEGER FROM public.family_members fm WHERE fm.family_id = f.id AND fm.user_id IS NOT NULL) AS linked_accounts,
        f.created_at
    FROM public.families f
    WHERE f.created_by = v_uid
       OR EXISTS (
           SELECT 1 FROM public.family_members fm
           WHERE fm.family_id = f.id AND fm.user_id = v_uid
       )
    ORDER BY (f.created_by = v_uid) DESC, f.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_family_groups() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_family_groups() TO authenticated;

-- 4.3 Perbarui create_family_invitation agar memastikan grup & pembuat tercatat pada family_members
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
    v_family public.families;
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

    IF p_family_member_id IS NOT NULL THEN
        SELECT fm.family_id INTO v_family_id
        FROM public.family_members fm
        WHERE fm.id = p_family_member_id
          AND public.is_family_member_or_owner(fm.family_id);

        IF v_family_id IS NULL THEN
            RAISE EXCEPTION 'Profil anggota keluarga tidak ditemukan atau tidak berada dalam otorisasi Anda.';
        END IF;
    ELSE
        SELECT * INTO v_family FROM public.ensure_my_family_group(NULL);
        v_family_id := v_family.id;
    END IF;

    SELECT au.id INTO v_target_user_id
    FROM auth.users au
    WHERE lower(au.email) = v_clean_email
    LIMIT 1;

    IF v_target_user_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.family_id = v_family_id AND fm.user_id = v_target_user_id
    ) THEN
        RAISE EXCEPTION 'Akun dengan email tersebut sudah tergabung dalam grup keluarga ini.';
    END IF;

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

-- 4.4 Perbarui respond_to_family_invitation:
--     - Mencegah akun yang tidak berhak menggunakan kode undangan milik email lain.
--     - Menggunakan birth_date = NULL (tanpa tanggal lahir hardcode).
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

-- 4.5 RPC: Keluar dari grup keluarga sesuai hak akses
CREATE OR REPLACE FUNCTION public.leave_family_group(
    p_family_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_owner_id UUID;
    v_next_owner UUID;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    SELECT created_by INTO v_owner_id
    FROM public.families
    WHERE id = p_family_id;

    IF v_owner_id IS NULL THEN
        RAISE EXCEPTION 'Grup keluarga tidak ditemukan.';
    END IF;

    IF v_owner_id <> v_uid AND NOT EXISTS (
        SELECT 1 FROM public.family_members
        WHERE family_id = p_family_id AND user_id = v_uid
    ) THEN
        RAISE EXCEPTION 'Anda tidak tergabung dalam grup keluarga ini.';
    END IF;

    IF v_owner_id = v_uid THEN
        SELECT user_id INTO v_next_owner
        FROM public.family_members
        WHERE family_id = p_family_id
          AND user_id IS NOT NULL
          AND user_id <> v_uid
        ORDER BY created_at ASC
        LIMIT 1;

        IF v_next_owner IS NOT NULL THEN
            UPDATE public.families
            SET created_by = v_next_owner,
                updated_at = NOW()
            WHERE id = p_family_id;
        ELSE
            RAISE EXCEPTION 'Anda adalah satu-satunya pemilik akun di grup ini. Undang anggota lain terlebih dahulu sebelum keluar dari grup.';
        END IF;
    END IF;

    DELETE FROM public.family_members
    WHERE family_id = p_family_id
      AND user_id = v_uid;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.leave_family_group(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_family_group(UUID) TO authenticated;

-- =============================================================================
-- BAGIAN 5: SINKRONISASI PROFIL ANGGOTA TERHUBUNG & DEDUPLIKASI PUSH SOS
-- =============================================================================

-- 5.1 Sinkronisasi otomatis nama pada public.family_members saat pemilik akun mengubah
--     full_name di public.profiles (hanya menyinkronkan baris miliknya sendiri: user_id = NEW.id;
--     TIDAK pernah menimpa emergency_contact anggota keluarga lain).
CREATE OR REPLACE FUNCTION public.sync_profile_name_to_linked_family_members()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_next_name TEXT;
BEGIN
    v_next_name := NULLIF(TRIM(COALESCE(NEW.full_name, NEW.callsign, '')), '');
    IF v_next_name IS NOT NULL AND (
        NEW.full_name IS DISTINCT FROM OLD.full_name
        OR NEW.callsign IS DISTINCT FROM OLD.callsign
    ) THEN
        UPDATE public.family_members
        SET name = LEFT(v_next_name, 100),
            updated_at = NOW()
        WHERE user_id = NEW.id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_name_to_family_members ON public.profiles;
CREATE TRIGGER trg_sync_profile_name_to_family_members
    AFTER UPDATE OF full_name, callsign ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_profile_name_to_linked_family_members();

-- 5.2 Kolom deduplikasi push SOS
ALTER TABLE public.sos_requests
    ADD COLUMN IF NOT EXISTS activated_notified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS ended_notified_at TIMESTAMPTZ;

COMMENT ON COLUMN public.sos_requests.activated_notified_at IS
'Penanda waktu pengiriman push aktivasi SOS agar permintaan berulang tidak memicu duplikasi notifikasi.';

COMMENT ON COLUMN public.sos_requests.ended_notified_at IS
'Penanda waktu pengiriman push penghentian SOS agar tidak mengirim notifikasi ganda.';
