-- =============================================================================
-- CareFam — Migration 15: Storage Bucket & RLS untuk Thumbnail Edukasi Kesehatan
-- Berkas: supabase/sql/15_education_thumbnail_storage.sql
-- Sifat: Idempotent & Non-Destructive
-- =============================================================================

-- 1. Bucket publik khusus gambar thumbnail artikel edukasi (bukan data medis privat)
INSERT INTO storage.buckets (id, name, public)
VALUES ('health-education', 'health-education', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- 2. RLS Storage: semua pengguna dapat membaca thumbnail artikel edukasi,
--    namun hanya Administrator yang dapat mengunggah, memperbarui, atau menghapus file.
DROP POLICY IF EXISTS "health_education_bucket_select" ON storage.objects;
CREATE POLICY "health_education_bucket_select"
ON storage.objects
FOR SELECT
TO public
USING (bucket_id = 'health-education');

DROP POLICY IF EXISTS "health_education_bucket_insert_admin" ON storage.objects;
CREATE POLICY "health_education_bucket_insert_admin"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'health-education'
    AND public.is_admin()
);

DROP POLICY IF EXISTS "health_education_bucket_update_admin" ON storage.objects;
CREATE POLICY "health_education_bucket_update_admin"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
    bucket_id = 'health-education'
    AND public.is_admin()
)
WITH CHECK (
    bucket_id = 'health-education'
    AND public.is_admin()
);

DROP POLICY IF EXISTS "health_education_bucket_delete_admin" ON storage.objects;
CREATE POLICY "health_education_bucket_delete_admin"
ON storage.objects
FOR DELETE
TO authenticated
USING (
    bucket_id = 'health-education'
    AND public.is_admin()
);
