-- =============================================================================
-- CareFam — Migration 13: Hospital Coordinates for Real GPS Distance Sorting
-- Berkas: supabase/sql/13_hospitals_coordinates.sql
-- Sifat: Idempotent & Non-Destructive (tidak membuat koordinat dummy)
-- =============================================================================

ALTER TABLE public.hospitals
    ADD COLUMN IF NOT EXISTS latitude NUMERIC(10, 7),
    ADD COLUMN IF NOT EXISTS longitude NUMERIC(10, 7);

ALTER TABLE public.hospitals
    DROP CONSTRAINT IF EXISTS chk_hospitals_latitude,
    DROP CONSTRAINT IF EXISTS chk_hospitals_longitude,
    DROP CONSTRAINT IF EXISTS chk_hospitals_coord_pair;

ALTER TABLE public.hospitals
    ADD CONSTRAINT chk_hospitals_latitude CHECK (
        latitude IS NULL OR (latitude >= -90 AND latitude <= 90)
    ),
    ADD CONSTRAINT chk_hospitals_longitude CHECK (
        longitude IS NULL OR (longitude >= -180 AND longitude <= 180)
    ),
    ADD CONSTRAINT chk_hospitals_coord_pair CHECK (
        (latitude IS NULL AND longitude IS NULL)
        OR (latitude IS NOT NULL AND longitude IS NOT NULL)
    );

CREATE INDEX IF NOT EXISTS idx_hospitals_coords
    ON public.hospitals (latitude, longitude)
    WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

COMMENT ON COLUMN public.hospitals.latitude IS
'Koordinat lintang fasilitas kesehatan untuk perhitungan jarak garis lurus (Haversine). Diisi oleh Admin dari koordinat resmi.';

COMMENT ON COLUMN public.hospitals.longitude IS
'Koordinat bujur fasilitas kesehatan untuk perhitungan jarak garis lurus (Haversine). Diisi oleh Admin dari koordinat resmi.';
