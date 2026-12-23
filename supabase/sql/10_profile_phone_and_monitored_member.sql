-- =============================================================================
-- CareFam — Migration 10: Profile Phone Verification Flag, Monitored Member State,
--           & Scoped Family Contact Lookup
-- Berkas: supabase/sql/10_profile_phone_and_monitored_member.sql
-- Sifat: Idempotent & Non-Destructive (tidak menghapus data lama)
-- =============================================================================

-- 1. Pastikan kolom phone_number tersedia & tambahkan status verifikasi eksplisit
--    pada public.profiles (tidak pernah menganggap nomor terverifikasi tanpa proses verifikasi)
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS phone_number VARCHAR(20),
    ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.profiles.phone_verified IS
'Status verifikasi nomor telepon pengguna. Selalu FALSE hingga melalui proses verifikasi resmi.';

-- Pastikan RLS ketat pada public.profiles tetap aktif (pengguna hanya mengubah profilnya sendiri)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_update_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_own_or_admin" ON public.profiles
    FOR UPDATE
    USING (id = auth.uid() OR public.is_admin())
    WITH CHECK (id = auth.uid() OR public.is_admin());

-- 2. Simpan ID anggota keluarga yang sedang dipantau pada preferensi pengguna
--    NULL menandakan pemantauan dinonaktifkan secara sadar oleh pengguna.
ALTER TABLE public.user_notification_preferences
    ADD COLUMN IF NOT EXISTS monitored_family_member_id UUID
        REFERENCES public.family_members(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.user_notification_preferences.monitored_family_member_id IS
'ID anggota keluarga yang sedang dipantau secara aktif oleh pengguna (NULL jika pemantauan dinonaktifkan).';

-- 3. RPC terbatas untuk membaca nomor telepon profil akun keluarga yang benar-benar tertaut
--    pada keluarga yang sama (tanpa membuka akses SELECT bebas pada tabel public.profiles).
CREATE OR REPLACE FUNCTION public.get_linked_family_member_contacts()
RETURNS TABLE (
    member_id UUID,
    linked_user_id UUID,
    profile_phone_number VARCHAR,
    profile_phone_verified BOOLEAN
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
        p.phone_number AS profile_phone_number,
        COALESCE(p.phone_verified, FALSE) AS profile_phone_verified
    FROM public.family_members fm
    JOIN public.families f ON f.id = fm.family_id
    JOIN public.profiles p ON p.id = fm.user_id
    WHERE fm.user_id IS NOT NULL
      AND fm.user_id <> auth.uid()
      AND (
          f.created_by = auth.uid()
          OR public.can_access_member_data(fm.id)
      );
END;
$$;

REVOKE ALL ON FUNCTION public.get_linked_family_member_contacts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_linked_family_member_contacts() TO authenticated;
