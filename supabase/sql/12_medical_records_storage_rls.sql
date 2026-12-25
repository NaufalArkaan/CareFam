-- =============================================================================
-- CareFam — Migration 12: Medical Records Private Storage RLS & File Metadata
-- Berkas: supabase/sql/12_medical_records_storage_rls.sql
-- Sifat: Idempotent & Non-Destructive (tidak menghapus data lama)
-- =============================================================================

-- 1. Metadata lampiran non-sensitif pada tabel public.medical_records
ALTER TABLE public.medical_records
    ADD COLUMN IF NOT EXISTS attachment_mime_type VARCHAR(120),
    ADD COLUMN IF NOT EXISTS attachment_size_bytes BIGINT;

-- 2. Pastikan bucket 'medical-records' ada dan bersifat PRIVATE (public = false)
INSERT INTO storage.buckets (id, name, public)
VALUES ('medical-records', 'medical-records', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- 3. Fungsi helper Security Definer untuk mengevaluasi hak akses file di bucket medical-records
--    Mendukung konvensi path baru: 'family/<family_member_uuid>/<filename>'
--    serta path legacy yang direferensikan di public.medical_records.attachment_url
CREATE OR REPLACE FUNCTION public.can_access_medical_storage_object(object_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
    v_second_segment TEXT;
    v_member_uuid UUID;
BEGIN
    IF auth.uid() IS NULL OR object_name IS NULL OR length(trim(object_name)) = 0 THEN
        RETURN FALSE;
    END IF;

    -- Konvensi path baru: family/<family_member_id>/<nama_file>
    IF split_part(object_name, '/', 1) = 'family' THEN
        v_second_segment := split_part(object_name, '/', 2);
        IF v_second_segment ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            v_member_uuid := v_second_segment::UUID;
            RETURN public.can_access_member_data(v_member_uuid);
        END IF;
    END IF;

    -- Dukungan file lama yang sudah tercatat pada kolom attachment_url
    RETURN EXISTS (
        SELECT 1
        FROM public.medical_records mr
        WHERE mr.attachment_url IS NOT NULL
          AND (
              mr.attachment_url = object_name
              OR mr.attachment_url = 'medical-records/' || object_name
          )
          AND public.can_access_member_data(mr.family_member_id)
    );
END;
$$;

-- 4. Policy RLS Storage Bucket 'medical-records'
DROP POLICY IF EXISTS "admin_read_medical_records_bucket" ON storage.objects;
DROP POLICY IF EXISTS "medical_records_bucket_select" ON storage.objects;
CREATE POLICY "medical_records_bucket_select"
ON storage.objects
FOR SELECT
TO authenticated
USING (
    bucket_id = 'medical-records'
    AND (
        public.is_admin()
        OR public.can_access_medical_storage_object(name)
    )
);

DROP POLICY IF EXISTS "medical_records_bucket_insert" ON storage.objects;
CREATE POLICY "medical_records_bucket_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'medical-records'
    AND public.can_access_medical_storage_object(name)
);

DROP POLICY IF EXISTS "medical_records_bucket_update" ON storage.objects;
CREATE POLICY "medical_records_bucket_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
    bucket_id = 'medical-records'
    AND public.can_access_medical_storage_object(name)
)
WITH CHECK (
    bucket_id = 'medical-records'
    AND public.can_access_medical_storage_object(name)
);

DROP POLICY IF EXISTS "medical_records_bucket_delete" ON storage.objects;
CREATE POLICY "medical_records_bucket_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
    bucket_id = 'medical-records'
    AND public.can_access_medical_storage_object(name)
);
