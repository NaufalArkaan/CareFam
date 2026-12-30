-- =============================================================================
-- CareFam — Migration 22: Deduplikasi Push Artikel Edukasi & Publikasi Realtime
-- Berkas: supabase/sql/22_education_push_dedupe_and_realtime.sql
-- Dependensi: 03_health_education.sql
-- Sifat: Idempotent & Non-Destructive (tidak mengubah/menghapus artikel lama)
-- =============================================================================

DO $$
BEGIN
    IF to_regclass('public.health_education') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: jalankan 03_health_education.sql terlebih dahulu.';
    END IF;
END $$;

-- 1. Kolom penanda waktu siaran push edukasi untuk mencegah notifikasi duplikat
--    ketika artikel yang sudah terbit diedit atau di-toggle statusnya kembali.
ALTER TABLE public.health_education
    ADD COLUMN IF NOT EXISTS push_notified_at TIMESTAMPTZ;

COMMENT ON COLUMN public.health_education.push_notified_at IS
'Penanda waktu saat push notification artikel edukasi pertama kali disiarkan agar tidak terkirim ganda.';

-- 2. Pastikan artikel published lama memiliki published_at yang valid
UPDATE public.health_education
SET published_at = COALESCE(published_at, created_at, NOW())
WHERE status = 'published'
  AND published_at IS NULL;

-- 3. Aktifkan Supabase Realtime untuk public.health_education agar daftar & dashboard user
--    langsung tersinkronisasi ketika Admin menerbitkan, mengedit, atau menghapus artikel.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'health_education'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.health_education;
        END IF;
    END IF;
END $$;
