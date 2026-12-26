-- =============================================================================
-- CareFam — Migration 18: Pemisahan Role Akses vs Hubungan Keluarga,
--           Perbaikan RLS UPDATE family_members (Anti-PGRST116 & Anti-Rekursi),
--           Transfer Kepemilikan Wajib, & Keluarkan Anggota oleh Pemilik Grup
-- Berkas: supabase/sql/18_family_member_roles_rls_and_group_governance.sql
-- Dependensi Wajib: 01, 14, 16, 17 (jalankan sesuai urutan)
-- Sifat: Idempotent & Non-Destructive (tidak menghapus data keluarga yang sudah ada)
-- =============================================================================

-- =============================================================================
-- BAGIAN 0: PRE-FLIGHT CHECK DEPENDENSI
-- =============================================================================
DO $$
BEGIN
    IF to_regclass('public.profiles') IS NULL
       OR to_regclass('public.families') IS NULL
       OR to_regclass('public.family_members') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan 01_carefam_schema.sql terlebih dahulu.';
    END IF;

    IF to_regclass('public.family_invitations') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan Migration 14, 16, dan 17 terlebih dahulu.';
    END IF;
END $$;

-- =============================================================================
-- BAGIAN 1: PEMISAHAN ROLE AKSES (member_role) DARI HUBUNGAN KELUARGA (relationship)
-- =============================================================================
-- Hubungan keluarga (Ayah, Ibu, Anak, Saudara, dll.) murni deskriptif.
-- Hak akses grup diatur oleh families.created_by dan family_members.member_role ('owner' | 'member').

ALTER TABLE public.family_members
    ADD COLUMN IF NOT EXISTS member_role VARCHAR(20) NOT NULL DEFAULT 'member';

ALTER TABLE public.family_members
    DROP CONSTRAINT IF EXISTS chk_family_members_member_role;
ALTER TABLE public.family_members
    ADD CONSTRAINT chk_family_members_member_role
    CHECK (member_role IN ('owner', 'member'));

COMMENT ON COLUMN public.family_members.member_role IS
'Role akses grup keluarga: owner (pemilik grup) atau member (anggota). Terpisah dari kolom relationship.';

-- Pastikan setiap pemilik grup di public.families memiliki baris keanggotaan dirinya sendiri
INSERT INTO public.family_members (
    family_id,
    user_id,
    name,
    birth_date,
    relationship,
    emergency_contact,
    member_role
)
SELECT
    f.id,
    f.created_by,
    COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.callsign), ''), 'Pemilik Grup'),
    NULL,
    'Kepala Keluarga',
    p.phone_number,
    'owner'
FROM public.families f
JOIN public.profiles p ON p.id = f.created_by
WHERE NOT EXISTS (
    SELECT 1
    FROM public.family_members fm
    WHERE fm.family_id = f.id
      AND fm.user_id = f.created_by
);

-- Backfill member_role tanpa mengubah data relationship, kontak, maupun keterhubungan akun
DO $$
BEGIN
    PERFORM set_config('carefam.internal_group_op', 'on', true);

    UPDATE public.family_members fm
    SET member_role = CASE
        WHEN fm.user_id IS NOT NULL AND fm.user_id = f.created_by THEN 'owner'
        ELSE 'member'
    END
    FROM public.families f
    WHERE f.id = fm.family_id
      AND fm.member_role IS DISTINCT FROM (
          CASE
              WHEN fm.user_id IS NOT NULL AND fm.user_id = f.created_by THEN 'owner'
              ELSE 'member'
          END
      );
END $$;

-- Jamin maksimal 1 owner per grup keluarga dan 1 baris per akun dalam 1 grup
CREATE UNIQUE INDEX IF NOT EXISTS uq_family_members_single_owner
    ON public.family_members (family_id)
    WHERE member_role = 'owner';

CREATE UNIQUE INDEX IF NOT EXISTS uq_family_members_family_user
    ON public.family_members (family_id, user_id)
    WHERE user_id IS NOT NULL;

-- =============================================================================
-- BAGIAN 2: HELPER RLS SECURITY DEFINER & TRIGGER INTEGRITAS KETAT
-- =============================================================================

-- Helper SECURITY DEFINER untuk mengecek apakah auth.uid() adalah pemilik grup (tanpa rekursi RLS)
CREATE OR REPLACE FUNCTION public.is_family_owner(target_family_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.families f
        WHERE f.id = target_family_id
          AND f.created_by = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.is_family_owner(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_family_owner(UUID) TO authenticated;

COMMENT ON FUNCTION public.is_family_owner(UUID) IS
'Mengembalikan TRUE jika auth.uid() adalah pemilik (created_by) pada target_family_id.';

-- Perkuat trigger integritas family_members:
-- 1. Melarang perpindahan family_id melalui edit profil oleh siapa pun.
-- 2. Melarang manipulasi member_role melalui edit profil (hanya melalui RPC transfer_family_ownership).
-- 3. Melarang manipulasi user_id melalui edit profil (hanya melalui RPC undangan resmi / cascade sistem).
-- 4. Perubahan relationship TIDAK PERNAH mengubah hak akses pengguna.
CREATE OR REPLACE FUNCTION public.protect_family_members_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    -- Izinkan operasi sistem/cascade internal Supabase Auth atau RPC terverifikasi CareFam
    IF (
        CURRENT_USER IN ('postgres', 'service_role', 'supabase_admin', 'supabase_auth_admin')
        AND auth.uid() IS NULL
    ) OR current_setting('carefam.internal_group_op', true) = 'on' THEN
        RETURN NEW;
    END IF;

    -- 1. Dilarang memindahkan anggota ke family_id lain melalui edit profil
    IF NEW.family_id IS DISTINCT FROM OLD.family_id THEN
        RAISE EXCEPTION 'Pelanggaran Integritas: Anggota tidak dapat dipindahkan ke grup keluarga lain melalui edit profil.';
    END IF;

    -- 2. Dilarang mengubah role akses (owner/member) melalui edit profil
    IF NEW.member_role IS DISTINCT FROM OLD.member_role AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Pelanggaran Hak Akses: Role akses grup tidak dapat diubah melalui edit profil. Gunakan fitur pengalihan kepemilikan.';
    END IF;

    -- 3. Dilarang memanipulasi tautan akun user_id melalui edit profil
    IF NEW.user_id IS DISTINCT FROM OLD.user_id AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Pelanggaran Hak Akses: Tautan akun user_id tidak dapat diubah melalui edit profil.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_family_members_integrity ON public.family_members;
CREATE TRIGGER trg_protect_family_members_integrity
    BEFORE UPDATE ON public.family_members
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_family_members_integrity();

-- =============================================================================
-- BAGIAN 3: PERBAIKAN RLS POLICY public.family_members (KETAT & BEBAS REKURSI)
-- =============================================================================
-- Menghapus subquery self-referencing ke public.family_members di dalam WITH CHECK
-- dan menghilangkan celah anggota biasa mengedit profil anggota lain.

ALTER TABLE public.family_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "family_members_select_family_or_admin" ON public.family_members;
CREATE POLICY "family_members_select_family_or_admin"
ON public.family_members
FOR SELECT
TO authenticated
USING (
    public.is_family_member_or_owner(family_id)
    OR public.is_admin()
);

-- Hanya pemilik grup yang boleh menambah profil tanggungan (user_id IS NULL, member_role = 'member')
-- atau profil dirinya sendiri (user_id = auth.uid(), member_role = 'owner').
-- Anggota akun baru bergabung melalui RPC respond_to_family_invitation().
DROP POLICY IF EXISTS "family_members_insert_owner_or_admin" ON public.family_members;
CREATE POLICY "family_members_insert_owner_or_admin"
ON public.family_members
FOR INSERT
TO authenticated
WITH CHECK (
    (
        public.is_family_owner(family_id)
        AND (
            (user_id IS NULL AND member_role = 'member')
            OR (user_id = auth.uid() AND member_role = 'owner')
        )
    )
    OR public.is_admin()
);

-- Pembaruan profil:
-- - Pemilik grup (owner) dapat memperbarui profil dan hubungan anggota di grupnya.
-- - Anggota terhubung (member) HANYA dapat memperbarui baris profil miliknya sendiri (user_id = auth.uid()).
-- - Anggota biasa TIDAK dapat memperbarui profil anggota lain maupun profil tanggungan.
-- - Kolom family_id, user_id, dan member_role tetap terkunci oleh trigger protect_family_members_integrity.
DROP POLICY IF EXISTS "family_members_update_owner_or_self" ON public.family_members;
CREATE POLICY "family_members_update_owner_or_self"
ON public.family_members
FOR UPDATE
TO authenticated
USING (
    public.is_family_owner(family_id)
    OR user_id = auth.uid()
    OR public.is_admin()
)
WITH CHECK (
    public.is_family_owner(family_id)
    OR user_id = auth.uid()
    OR public.is_admin()
);

-- Penghapusan baris langsung hanya untuk pemilik grup terhadap anggota selain dirinya sendiri
-- (untuk keluar grup, gunakan RPC leave_family_group; untuk mengeluarkan anggota, gunakan RPC remove_family_member_from_group).
DROP POLICY IF EXISTS "family_members_delete_owner_or_admin" ON public.family_members;
CREATE POLICY "family_members_delete_owner_or_admin"
ON public.family_members
FOR DELETE
TO authenticated
USING (
    (
        public.is_family_owner(family_id)
        AND (user_id IS NULL OR user_id <> auth.uid())
    )
    OR public.is_admin()
);

-- =============================================================================
-- BAGIAN 4: PEMBARUAN RPC PENGELOLAAN GRUP & PENGALIHAN KEPEMILIKAN
-- =============================================================================

-- 4.1 Perbarui ensure_my_family_group agar mengisi member_role secara akurat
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

    PERFORM set_config('carefam.internal_group_op', 'on', true);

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

    -- 1. Cek grup yang dimiliki sendiri
    SELECT f.* INTO v_family
    FROM public.families f
    WHERE f.created_by = v_uid
    ORDER BY f.created_at ASC
    LIMIT 1;

    -- 2. Jika belum punya grup sendiri dan tidak eksplisit memberi nama grup baru,
    --    gunakan grup tempat pengguna tergabung sebagai anggota
    IF v_family.id IS NULL AND v_clean_name IS NULL THEN
        SELECT f.* INTO v_family
        FROM public.families f
        JOIN public.family_members fm ON fm.family_id = f.id
        WHERE fm.user_id = v_uid
        ORDER BY fm.created_at ASC
        LIMIT 1;
    END IF;

    -- 3. Jika masih belum punya grup, buat grup baru dengan pengguna sebagai owner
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

    -- Pastikan pengguna memiliki baris keanggotaan dengan member_role konsisten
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
            emergency_contact,
            member_role
        ) VALUES (
            v_family.id,
            v_uid,
            LEFT(v_display_name, 100),
            NULL,
            CASE WHEN v_family.created_by = v_uid THEN 'Kepala Keluarga' ELSE 'Anggota Keluarga' END,
            v_phone,
            CASE WHEN v_family.created_by = v_uid THEN 'owner' ELSE 'member' END
        );
    END IF;

    INSERT INTO public.user_notification_preferences (user_id, sos_notifications_consent)
    VALUES (v_uid, TRUE)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN v_family;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_my_family_group(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_my_family_group(TEXT) TO authenticated;

-- 4.2 Perbarui respond_to_family_invitation agar menandai operasi internal,
--     menetapkan member_role = 'member', mencegah duplikasi, dan menjaga kontak/push consent.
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

    PERFORM set_config('carefam.internal_group_op', 'on', true);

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

    -- Anti-duplikasi profil & penautan user_id yang konsisten:
    IF EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.family_id = v_inv.family_id AND fm.user_id = v_uid
    ) THEN
        UPDATE public.family_members
        SET name = COALESCE(NULLIF(trim(v_profile_name), ''), name),
            emergency_contact = COALESCE(emergency_contact, v_profile_phone),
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
            member_role = 'member',
            name = COALESCE(NULLIF(trim(v_profile_name), ''), name),
            emergency_contact = COALESCE(emergency_contact, v_profile_phone),
            updated_at = NOW()
        WHERE id = v_inv.family_member_id;
    ELSE
        INSERT INTO public.family_members (
            family_id,
            user_id,
            name,
            birth_date,
            relationship,
            emergency_contact,
            member_role
        ) VALUES (
            v_inv.family_id,
            v_uid,
            COALESCE(v_profile_name, 'Anggota Keluarga'),
            NULL,
            COALESCE(NULLIF(trim(v_inv.relationship), ''), 'Keluarga'),
            v_profile_phone,
            'member'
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

-- 4.3 RPC Baru: Alihkan kepemilikan grup keluarga secara eksplisit ke anggota terhubung lain
CREATE OR REPLACE FUNCTION public.transfer_family_ownership(
    p_family_id UUID,
    p_new_owner_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_current_owner UUID;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    IF p_family_id IS NULL OR p_new_owner_user_id IS NULL THEN
        RAISE EXCEPTION 'Data grup dan calon pemilik baru wajib dipilih.';
    END IF;

    SELECT created_by INTO v_current_owner
    FROM public.families
    WHERE id = p_family_id;

    IF v_current_owner IS NULL THEN
        RAISE EXCEPTION 'Grup keluarga tidak ditemukan.';
    END IF;

    IF v_current_owner <> v_uid THEN
        RAISE EXCEPTION 'Hanya pemilik grup saat ini yang dapat mengalihkan kepemilikan.';
    END IF;

    IF p_new_owner_user_id = v_uid THEN
        RAISE EXCEPTION 'Pilih anggota terhubung lain sebagai pemilik grup baru.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.family_members fm
        WHERE fm.family_id = p_family_id
          AND fm.user_id = p_new_owner_user_id
    ) THEN
        RAISE EXCEPTION 'Calon pemilik baru harus merupakan anggota dengan akun terhubung di grup keluarga ini.';
    END IF;

    PERFORM set_config('carefam.internal_group_op', 'on', true);

    -- 1. Turunkan role pemilik lama terlebih dahulu agar unique index single_owner tidak bentrok
    UPDATE public.family_members
    SET member_role = 'member',
        updated_at = NOW()
    WHERE family_id = p_family_id
      AND member_role = 'owner';

    -- 2. Perbarui pemilik di tabel families
    UPDATE public.families
    SET created_by = p_new_owner_user_id,
        updated_at = NOW()
    WHERE id = p_family_id;

    -- 3. Tetapkan role owner pada calon pemilik baru (TANPA mengubah relationship siapa pun)
    UPDATE public.family_members
    SET member_role = 'owner',
        updated_at = NOW()
    WHERE family_id = p_family_id
      AND user_id = p_new_owner_user_id;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_family_ownership(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_family_ownership(UUID, UUID) TO authenticated;

-- 4.4 RPC Baru: Pemilik grup mengeluarkan anggota (baik akun terhubung maupun profil tanggungan)
CREATE OR REPLACE FUNCTION public.remove_family_member_from_group(
    p_family_member_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_target public.family_members;
    v_owner_id UUID;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    SELECT * INTO v_target
    FROM public.family_members
    WHERE id = p_family_member_id;

    IF v_target.id IS NULL THEN
        RAISE EXCEPTION 'Anggota keluarga tidak ditemukan.';
    END IF;

    SELECT created_by INTO v_owner_id
    FROM public.families
    WHERE id = v_target.family_id;

    IF v_owner_id IS NULL OR v_owner_id <> v_uid THEN
        RAISE EXCEPTION 'Hanya pemilik grup yang dapat mengeluarkan anggota dari grup keluarga.';
    END IF;

    IF v_target.user_id = v_uid OR v_target.member_role = 'owner' THEN
        RAISE EXCEPTION 'Pemilik grup tidak dapat mengeluarkan dirinya sendiri. Alihkan kepemilikan terlebih dahulu lalu gunakan opsi Keluar Grup.';
    END IF;

    PERFORM set_config('carefam.internal_group_op', 'on', true);

    -- Batalkan undangan pending yang tertaut ke baris anggota ini (jika ada)
    UPDATE public.family_invitations
    SET status = 'cancelled',
        updated_at = NOW()
    WHERE family_member_id = v_target.id
      AND status = 'pending';

    -- Hapus keanggotaan dari grup (akun, profil, nomor telepon, & push token pengguna tetap aman)
    DELETE FROM public.family_members
    WHERE id = v_target.id;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_family_member_from_group(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_family_member_from_group(UUID) TO authenticated;

-- 4.5 Perbarui leave_family_group:
--     - Anggota biasa dapat keluar secara mandiri.
--     - Pemilik grup WAJIB mengalihkan kepemilikan secara eksplisit jika masih ada anggota terhubung lain.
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
    v_other_linked_count INTEGER;
    v_other_dependent_count INTEGER;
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

    PERFORM set_config('carefam.internal_group_op', 'on', true);

    IF v_owner_id = v_uid THEN
        SELECT COUNT(*)::INTEGER INTO v_other_linked_count
        FROM public.family_members
        WHERE family_id = p_family_id
          AND user_id IS NOT NULL
          AND user_id <> v_uid;

        IF v_other_linked_count > 0 THEN
            RAISE EXCEPTION 'Anda masih menjadi pemilik grup. Alihkan kepemilikan ke anggota lain terlebih dahulu sebelum keluar dari grup.';
        END IF;

        SELECT COUNT(*)::INTEGER INTO v_other_dependent_count
        FROM public.family_members
        WHERE family_id = p_family_id
          AND user_id IS NULL;

        IF v_other_dependent_count > 0 THEN
            RAISE EXCEPTION 'Masih terdapat profil anggota tanpa akun di grup ini. Hapus profil tersebut atau undang anggota terhubung untuk menerima kepemilikan terlebih dahulu.';
        END IF;

        -- Pemilik adalah satu-satunya anggota di grup -> hapus grup dengan aman
        DELETE FROM public.families
        WHERE id = p_family_id;

        RETURN TRUE;
    END IF;

    -- Anggota biasa keluar secara mandiri (akun, nomor telepon, dan token push tetap utuh)
    DELETE FROM public.family_members
    WHERE family_id = p_family_id
      AND user_id = v_uid;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.leave_family_group(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_family_group(UUID) TO authenticated;

-- 4.6 Perbarui trigger sinkronisasi nama profil agar menandai operasi internal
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
        PERFORM set_config('carefam.internal_group_op', 'on', true);

        UPDATE public.family_members
        SET name = LEFT(v_next_name, 100),
            updated_at = NOW()
        WHERE user_id = NEW.id;
    END IF;
    RETURN NEW;
END;
$$;
