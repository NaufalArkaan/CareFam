-- =============================================================================
-- CareFam — Migration 20: Health Reminders Personal vs Family Scope,
--           Normalized Recipients & Completions, Strict RLS & Integrity,
--           Server-Side Dispatch Queue, & Delivery Logs (Terpisah dari SOS)
-- Berkas: supabase/sql/20_health_reminders_family_push_and_rls.sql
-- Dependensi Wajib: 01, 07, 08, 14, 16, 18 (jalankan sesuai urutan)
-- Sifat: Idempotent, Non-Destructive, Konservatif terhadap data lama
-- =============================================================================

-- =============================================================================
-- BAGIAN 0: PRE-FLIGHT CHECK DEPENDENSI
-- =============================================================================
DO $$
BEGIN
    IF to_regclass('public.profiles') IS NULL
       OR to_regclass('public.families') IS NULL
       OR to_regclass('public.family_members') IS NULL
       OR to_regclass('public.health_reminders') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: pastikan Migration 01 sudah dijalankan.';
    END IF;

    IF to_regclass('public.user_notification_preferences') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: pastikan Migration 07 & 08 sudah dijalankan.';
    END IF;

    IF to_regclass('public.user_push_tokens') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: pastikan Migration 14, 16, & 18 sudah dijalankan.';
    END IF;
END $$;

-- =============================================================================
-- BAGIAN 1: PERLINDUNGAN DATA (HAPUS RISIKO ON DELETE CASCADE) & PERLUASAN
--           KOLOM public.health_reminders
-- =============================================================================

-- 1.1 Ubah FK family_member_id dari ON DELETE CASCADE -> ON DELETE SET NULL
--     agar saat anggota keluar / dikeluarkan dari grup, riwayat pengingat TIDAK hilang.
DO $$
DECLARE
    v_fk_name TEXT;
BEGIN
    SELECT con.conname INTO v_fk_name
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'health_reminders'
      AND con.contype = 'f'
      AND att.attname = 'family_member_id'
    LIMIT 1;

    IF v_fk_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.health_reminders DROP CONSTRAINT %I', v_fk_name);
    END IF;
END $$;

ALTER TABLE public.health_reminders
    ADD CONSTRAINT fk_health_reminders_family_member_set_null
    FOREIGN KEY (family_member_id)
    REFERENCES public.family_members(id)
    ON DELETE SET NULL;

-- 1.2 Tambahkan kolom arsitektur pengingat pribadi vs keluarga (non-destructive)
ALTER TABLE public.health_reminders
    ADD COLUMN IF NOT EXISTS scope VARCHAR(16) NOT NULL DEFAULT 'personal',
    ADD COLUMN IF NOT EXISTS recipient_mode VARCHAR(16) NOT NULL DEFAULT 'self',
    ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES public.families(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS subject_member_name VARCHAR(120),
    ADD COLUMN IF NOT EXISTS creator_name VARCHAR(120),
    ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta',
    ADD COLUMN IF NOT EXISTS schedule_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.health_reminders
    DROP CONSTRAINT IF EXISTS chk_health_reminders_scope;
ALTER TABLE public.health_reminders
    ADD CONSTRAINT chk_health_reminders_scope
    CHECK (scope IN ('personal', 'family'));

ALTER TABLE public.health_reminders
    DROP CONSTRAINT IF EXISTS chk_health_reminders_recipient_mode;
ALTER TABLE public.health_reminders
    ADD CONSTRAINT chk_health_reminders_recipient_mode
    CHECK (recipient_mode IN ('self', 'selected', 'all'));

ALTER TABLE public.health_reminders
    DROP CONSTRAINT IF EXISTS chk_health_reminders_scope_mode_consistency;
ALTER TABLE public.health_reminders
    ADD CONSTRAINT chk_health_reminders_scope_mode_consistency
    CHECK (
        (scope = 'personal' AND recipient_mode = 'self' AND family_id IS NULL)
        OR
        (scope = 'family' AND recipient_mode IN ('selected', 'all') AND family_id IS NOT NULL)
    );

COMMENT ON COLUMN public.health_reminders.scope IS
'Cakupan pengingat: personal (hanya pembuat, notifikasi lokal) atau family (dibagikan ke grup keluarga, remote push terjadwal).';

COMMENT ON COLUMN public.health_reminders.recipient_mode IS
'Mode penerima: self (untuk personal), selected (anggota tertentu pada health_reminder_recipients), atau all (seluruh anggota aktif grup).';

COMMENT ON COLUMN public.health_reminders.family_id IS
'Relasi eksplisit grup keluarga untuk pengingat dengan scope = family; NULL untuk scope = personal.';

COMMENT ON COLUMN public.health_reminders.subject_member_name IS
'Snapshot nama subjek pengingat agar riwayat tetap terbaca meskipun anggota keluar dari grup.';

COMMENT ON COLUMN public.health_reminders.timezone IS
'IANA timezone pembuat pengingat (mis. Asia/Jakarta, Asia/Makassar, Asia/Jayapura) untuk perhitungan jadwal server-side.';

COMMENT ON COLUMN public.health_reminders.schedule_version IS
'Versi jadwal yang bertambah otomatis saat waktu/frekuensi/offset/penerima berubah untuk membatalkan job lama.';

-- 1.3 Backfill KONSERVATIF untuk data lama:
--     - Lengkapi user_id bila ada baris lama yang masih NULL.
--     - Lengkapi subject_member_name dari family_members.name bila belum terisi.
--     - TIDAK mengubah pengingat lama menjadi scope = 'family' secara otomatis
--       agar tidak ada data pribadi lama yang tiba-tiba bocor atau terkirim ke seluruh grup.
UPDATE public.health_reminders hr
SET user_id = f.created_by
FROM public.family_members fm
JOIN public.families f ON f.id = fm.family_id
WHERE hr.family_member_id = fm.id
  AND hr.user_id IS NULL;

UPDATE public.health_reminders hr
SET subject_member_name = fm.name
FROM public.family_members fm
WHERE hr.family_member_id = fm.id
  AND (hr.subject_member_name IS NULL OR length(trim(hr.subject_member_name)) = 0);

UPDATE public.health_reminders hr
SET creator_name = COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.callsign), ''), 'Anggota Keluarga')
FROM public.profiles p
WHERE hr.user_id = p.id
  AND (hr.creator_name IS NULL OR length(trim(hr.creator_name)) = 0);

UPDATE public.health_reminders
SET scope = 'personal',
    recipient_mode = 'self',
    family_id = NULL
WHERE scope IS NULL
   OR (scope = 'family' AND family_id IS NULL);

CREATE INDEX IF NOT EXISTS idx_health_reminders_scope_family
    ON public.health_reminders (scope, family_id, is_active);

CREATE INDEX IF NOT EXISTS idx_health_reminders_user_scope
    ON public.health_reminders (user_id, scope);

-- 1.4 Preferensi pengingat keluarga terpisah total dari preferensi Emergency SOS
ALTER TABLE public.user_notification_preferences
    ADD COLUMN IF NOT EXISTS family_reminders_enabled BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN public.user_notification_preferences.family_reminders_enabled IS
'Preferensi menerima remote push notification pengingat kesehatan keluarga. Terpisah dari preferensi Emergency SOS.';

-- =============================================================================
-- BAGIAN 2: TABEL TERNORMALISASI PENERIMA, PENYELESAIAN, QUEUE JOB, & LOG PUSH
-- =============================================================================

-- 2.1 Tabel Penerima Terpilih (digunakan saat scope = 'family' & recipient_mode = 'selected')
CREATE TABLE IF NOT EXISTS public.health_reminder_recipients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_id UUID NOT NULL REFERENCES public.health_reminders(id) ON DELETE CASCADE,
    recipient_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    recipient_member_id UUID REFERENCES public.family_members(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_health_reminder_recipients_unique UNIQUE (reminder_id, recipient_user_id)
);

CREATE INDEX IF NOT EXISTS idx_hrr_reminder_id
    ON public.health_reminder_recipients (reminder_id);

CREATE INDEX IF NOT EXISTS idx_hrr_recipient_user
    ON public.health_reminder_recipients (recipient_user_id);

DROP TRIGGER IF EXISTS trg_health_reminder_recipients_updated_at
    ON public.health_reminder_recipients;
CREATE TRIGGER trg_health_reminder_recipients_updated_at
    BEFORE UPDATE ON public.health_reminder_recipients
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- 2.2 Tabel Penyelesaian Per Penerima & Per Occurrence
CREATE TABLE IF NOT EXISTS public.health_reminder_completions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_id UUID NOT NULL REFERENCES public.health_reminders(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    occurrence_date DATE NOT NULL,
    is_completed BOOLEAN NOT NULL DEFAULT TRUE,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_health_reminder_completions_unique UNIQUE (reminder_id, user_id, occurrence_date)
);

CREATE INDEX IF NOT EXISTS idx_hrc_reminder_date
    ON public.health_reminder_completions (reminder_id, occurrence_date);

CREATE INDEX IF NOT EXISTS idx_hrc_user_date
    ON public.health_reminder_completions (user_id, occurrence_date);

DROP TRIGGER IF EXISTS trg_health_reminder_completions_updated_at
    ON public.health_reminder_completions;
CREATE TRIGGER trg_health_reminder_completions_updated_at
    BEFORE UPDATE ON public.health_reminder_completions
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- 2.3 Tabel Antrean Jadwal Pengiriman Server-Side (Per Occurrence & Per Offset)
CREATE TABLE IF NOT EXISTS public.health_reminder_dispatch_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_id UUID NOT NULL REFERENCES public.health_reminders(id) ON DELETE CASCADE,
    schedule_version INTEGER NOT NULL DEFAULT 1,
    occurrence_date DATE NOT NULL,
    offset_key VARCHAR(24) NOT NULL,
    scheduled_for TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'retry', 'cancelled', 'skipped')),
    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    next_retry_at TIMESTAMPTZ,
    locked_at TIMESTAMPTZ,
    locked_by VARCHAR(80),
    last_error TEXT,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_hr_dispatch_jobs_occurrence UNIQUE (reminder_id, schedule_version, occurrence_date, offset_key)
);

CREATE INDEX IF NOT EXISTS idx_hr_dispatch_jobs_due
    ON public.health_reminder_dispatch_jobs (status, scheduled_for)
    WHERE status IN ('pending', 'retry', 'processing');

CREATE INDEX IF NOT EXISTS idx_hr_dispatch_jobs_reminder
    ON public.health_reminder_dispatch_jobs (reminder_id, schedule_version, status);

DROP TRIGGER IF EXISTS trg_hr_dispatch_jobs_updated_at
    ON public.health_reminder_dispatch_jobs;
CREATE TRIGGER trg_hr_dispatch_jobs_updated_at
    BEFORE UPDATE ON public.health_reminder_dispatch_jobs
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- 2.4 Tabel Log Pengiriman & Receipt Remote Push Pengingat (TERPISAH dari sos_notification_logs)
CREATE TABLE IF NOT EXISTS public.health_reminder_notification_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_id UUID REFERENCES public.health_reminders(id) ON DELETE SET NULL,
    job_id UUID REFERENCES public.health_reminder_dispatch_jobs(id) ON DELETE SET NULL,
    event_type VARCHAR(32) NOT NULL
        CHECK (event_type IN ('reminder_created', 'reminder_updated', 'reminder_due', 'reminder_cancelled')),
    occurrence_date DATE,
    offset_key VARCHAR(24),
    schedule_version INTEGER NOT NULL DEFAULT 1,
    sender_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    recipient_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    token_id UUID REFERENCES public.user_push_tokens(id) ON DELETE SET NULL,
    platform VARCHAR(20),
    masked_token VARCHAR(64),
    delivery_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (delivery_status IN ('pending', 'accepted', 'failed', 'retry', 'cancelled', 'skipped')),
    attempt_count INTEGER NOT NULL DEFAULT 1,
    ticket_id VARCHAR(120),
    ticket_error_code VARCHAR(80),
    ticket_error_message TEXT,
    receipt_status VARCHAR(20)
        CHECK (receipt_status IS NULL OR receipt_status IN ('pending', 'ok', 'error')),
    receipt_error_code VARCHAR(80),
    receipt_error_message TEXT,
    receipt_checked_at TIMESTAMPTZ,
    idempotency_key VARCHAR(180) NOT NULL,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_hr_notif_logs_idempotency UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hr_notif_logs_reminder
    ON public.health_reminder_notification_logs (reminder_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_hr_notif_logs_recipient
    ON public.health_reminder_notification_logs (recipient_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_hr_notif_logs_pending_receipts
    ON public.health_reminder_notification_logs (receipt_status, ticket_id)
    WHERE delivery_status = 'accepted' AND receipt_status = 'pending' AND ticket_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_hr_notif_logs_updated_at
    ON public.health_reminder_notification_logs;
CREATE TRIGGER trg_hr_notif_logs_updated_at
    BEFORE UPDATE ON public.health_reminder_notification_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- =============================================================================
-- BAGIAN 3: HELPER OTORISASI SECURITY DEFINER (ANTI-REKURSI RLS)
-- =============================================================================

-- 3.1 Cek apakah user tertentu adalah anggota aktif pada family_id tertentu
CREATE OR REPLACE FUNCTION public.is_user_active_in_family(
    p_family_id UUID,
    p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT p_family_id IS NOT NULL
       AND p_user_id IS NOT NULL
       AND (
           EXISTS (
               SELECT 1
               FROM public.families f
               WHERE f.id = p_family_id
                 AND f.created_by = p_user_id
           )
           OR EXISTS (
               SELECT 1
               FROM public.family_members fm
               WHERE fm.family_id = p_family_id
                 AND fm.user_id = p_user_id
           )
       );
$$;

REVOKE ALL ON FUNCTION public.is_user_active_in_family(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_user_active_in_family(UUID, UUID) TO authenticated;

-- 3.2 Cek apakah auth.uid() adalah pembuat (creator) dari sebuah pengingat
CREATE OR REPLACE FUNCTION public.is_health_reminder_creator(p_reminder_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.health_reminders hr
        WHERE hr.id = p_reminder_id
          AND hr.user_id = auth.uid()
          AND (
              hr.scope = 'personal'
              OR (hr.scope = 'family' AND public.is_user_active_in_family(hr.family_id, auth.uid()))
          )
    );
$$;

REVOKE ALL ON FUNCTION public.is_health_reminder_creator(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_health_reminder_creator(UUID) TO authenticated;

-- 3.3 Cek apakah user tertentu adalah penerima sah dari sebuah pengingat
CREATE OR REPLACE FUNCTION public.is_health_reminder_recipient(
    p_reminder_id UUID,
    p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.health_reminders hr
        WHERE hr.id = p_reminder_id
          AND (
              (hr.scope = 'personal' AND hr.user_id = p_user_id)
              OR (
                  hr.scope = 'family'
                  AND hr.family_id IS NOT NULL
                  AND public.is_user_active_in_family(hr.family_id, p_user_id)
                  AND (
                      hr.recipient_mode = 'all'
                      OR (
                          hr.recipient_mode = 'selected'
                          AND EXISTS (
                              SELECT 1
                              FROM public.health_reminder_recipients hrr
                              WHERE hrr.reminder_id = hr.id
                                AND hrr.recipient_user_id = p_user_id
                          )
                      )
                  )
              )
          )
    );
$$;

REVOKE ALL ON FUNCTION public.is_health_reminder_recipient(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_health_reminder_recipient(UUID, UUID) TO authenticated;

-- 3.4 Cek apakah auth.uid() berhak membaca pengingat tertentu
CREATE OR REPLACE FUNCTION public.can_view_health_reminder(p_reminder_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.health_reminders hr
        WHERE hr.id = p_reminder_id
          AND (
              (hr.scope = 'personal' AND hr.user_id = auth.uid())
              OR (
                  hr.scope = 'family'
                  AND hr.family_id IS NOT NULL
                  AND public.is_user_active_in_family(hr.family_id, auth.uid())
              )
          )
    );
$$;

REVOKE ALL ON FUNCTION public.can_view_health_reminder(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_health_reminder(UUID) TO authenticated;

-- =============================================================================
-- BAGIAN 4: TRIGGER INTEGRITAS & PEMBERSIHAN PENERIMA SAAT ANGGOTA KELUAR GRUP
-- =============================================================================

-- 4.1 Validasi integritas health_reminders & kenaikan schedule_version otomatis
CREATE OR REPLACE FUNCTION public.protect_health_reminders_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_member_family_id UUID;
    v_member_name TEXT;
    v_valid_tz BOOLEAN;
BEGIN
    -- Validasi timezone terhadap pg_timezone_names (fallback aman ke Asia/Jakarta)
    IF NEW.timezone IS NULL OR length(trim(NEW.timezone)) = 0 THEN
        NEW.timezone := 'Asia/Jakarta';
    ELSE
        SELECT EXISTS (
            SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone
        ) INTO v_valid_tz;
        IF NOT v_valid_tz THEN
            NEW.timezone := 'Asia/Jakarta';
        END IF;
    END IF;

    -- Pastikan scope & recipient_mode konsisten
    IF NEW.scope = 'personal' THEN
        NEW.recipient_mode := 'self';
        NEW.family_id := NULL;
    ELSIF NEW.scope = 'family' THEN
        IF NEW.recipient_mode NOT IN ('selected', 'all') THEN
            RAISE EXCEPTION 'Pengingat keluarga wajib menggunakan recipient_mode selected atau all.';
        END IF;
        IF NEW.family_id IS NULL THEN
            RAISE EXCEPTION 'Pengingat keluarga wajib memiliki family_id yang valid.';
        END IF;
    END IF;

    -- Snapshot nama pembuat dari public.profiles bila belum terisi
    IF NEW.user_id IS NOT NULL AND (NEW.creator_name IS NULL OR length(trim(NEW.creator_name)) = 0) THEN
        SELECT LEFT(COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.callsign), ''), 'Anggota Keluarga'), 120)
        INTO NEW.creator_name
        FROM public.profiles p
        WHERE p.id = NEW.user_id;
    END IF;

    -- Snapshot nama subjek & validasi konsistensi family_member_id terhadap family_id
    IF NEW.family_member_id IS NOT NULL THEN
        SELECT fm.family_id, fm.name
        INTO v_member_family_id, v_member_name
        FROM public.family_members fm
        WHERE fm.id = NEW.family_member_id;

        IF v_member_family_id IS NULL THEN
            RAISE EXCEPTION 'Anggota keluarga subjek pengingat tidak ditemukan.';
        END IF;

        IF NEW.scope = 'family' AND v_member_family_id <> NEW.family_id THEN
            RAISE EXCEPTION 'Subjek anggota keluarga harus berasal dari grup keluarga yang sama.';
        END IF;

        IF NEW.subject_member_name IS NULL OR length(trim(NEW.subject_member_name)) = 0 THEN
            NEW.subject_member_name := LEFT(v_member_name, 120);
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        -- Larang pemindahan kepemilikan user_id pada pengingat
        IF NEW.user_id IS DISTINCT FROM OLD.user_id
           AND CURRENT_USER NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
            RAISE EXCEPTION 'Pelanggaran Integritas: Pembuat pengingat (user_id) tidak dapat diubah.';
        END IF;

        -- Naikkan schedule_version bila konfigurasi jadwal, cakupan, atau status aktif berubah
        IF NEW.start_date IS DISTINCT FROM OLD.start_date
           OR NEW.reminder_time IS DISTINCT FROM OLD.reminder_time
           OR NEW.frequency IS DISTINCT FROM OLD.frequency
           OR NEW.notification_offsets IS DISTINCT FROM OLD.notification_offsets
           OR NEW.day_before_hour IS DISTINCT FROM OLD.day_before_hour
           OR NEW.day_before_minute IS DISTINCT FROM OLD.day_before_minute
           OR NEW.custom_offset_minutes IS DISTINCT FROM OLD.custom_offset_minutes
           OR NEW.timezone IS DISTINCT FROM OLD.timezone
           OR NEW.scope IS DISTINCT FROM OLD.scope
           OR NEW.recipient_mode IS DISTINCT FROM OLD.recipient_mode
           OR NEW.family_id IS DISTINCT FROM OLD.family_id
           OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
            NEW.schedule_version := COALESCE(OLD.schedule_version, 1) + 1;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_health_reminders_integrity
    ON public.health_reminders;
CREATE TRIGGER trg_protect_health_reminders_integrity
    BEFORE INSERT OR UPDATE ON public.health_reminders
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_health_reminders_integrity();

-- 4.2 Saat anggota keluar/dikeluarkan dari family_members, hapus dari daftar penerima
--     pengingat grup terkait agar tidak menerima push lagi (tanpa menghapus riwayat pengingat).
CREATE OR REPLACE FUNCTION public.cleanup_reminder_recipients_on_member_leave()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF OLD.user_id IS NOT NULL AND OLD.family_id IS NOT NULL THEN
        DELETE FROM public.health_reminder_recipients hrr
        USING public.health_reminders hr
        WHERE hrr.reminder_id = hr.id
          AND hr.family_id = OLD.family_id
          AND hrr.recipient_user_id = OLD.user_id;
    END IF;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_cleanup_reminder_recipients_on_member_leave
    ON public.family_members;
CREATE TRIGGER trg_cleanup_reminder_recipients_on_member_leave
    AFTER DELETE ON public.family_members
    FOR EACH ROW
    EXECUTE FUNCTION public.cleanup_reminder_recipients_on_member_leave();

-- =============================================================================
-- BAGIAN 5: MATERIALISASI JADWAL SERVER-SIDE & ATOMIC CLAIM (ANTI-DUPLIKAT)
-- =============================================================================

-- 5.1 Materialisasi job pengiriman untuk pengingat keluarga aktif (horizon default 8 hari)
CREATE OR REPLACE FUNCTION public.materialize_health_reminder_jobs(
    p_reminder_id UUID DEFAULT NULL,
    p_horizon_days INTEGER DEFAULT 8
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_horizon INTEGER := GREATEST(1, LEAST(COALESCE(p_horizon_days, 8), 30));
    v_rem RECORD;
    v_tz TEXT;
    v_today_local DATE;
    v_window_end DATE;
    v_occ_date DATE;
    v_offset TEXT;
    v_mins_before INTEGER;
    v_days_before INTEGER;
    v_fire_ts TIMESTAMPTZ;
    v_base_ts TIMESTAMPTZ;
    v_day_before_time TIME;
    v_inserted INTEGER := 0;
    v_row_count INTEGER := 0;
BEGIN
    -- 1. Batalkan job pending/retry yang sudah usang (version lama, nonaktif, berubah ke personal, atau once selesai)
    UPDATE public.health_reminder_dispatch_jobs j
    SET status = 'cancelled',
        last_error = 'Jadwal diperbarui, dinonaktifkan, atau bukan pengingat keluarga.',
        updated_at = NOW()
    FROM public.health_reminders hr
    WHERE j.reminder_id = hr.id
      AND (p_reminder_id IS NULL OR hr.id = p_reminder_id)
      AND j.status IN ('pending', 'retry')
      AND (
          j.schedule_version <> hr.schedule_version
          OR hr.scope <> 'family'
          OR hr.family_id IS NULL
          OR hr.is_active = FALSE
          OR (hr.frequency = 'once' AND hr.is_completed = TRUE)
      );

    -- 2. Materialisasi job untuk setiap pengingat keluarga aktif
    FOR v_rem IN
        SELECT
            hr.id,
            hr.family_id,
            hr.frequency,
            hr.start_date,
            hr.end_date,
            hr.reminder_time,
            hr.notification_offsets,
            hr.day_before_hour,
            hr.day_before_minute,
            hr.custom_offset_minutes,
            hr.timezone,
            hr.schedule_version
        FROM public.health_reminders hr
        WHERE (p_reminder_id IS NULL OR hr.id = p_reminder_id)
          AND hr.scope = 'family'
          AND hr.family_id IS NOT NULL
          AND hr.is_active = TRUE
          AND NOT (hr.frequency = 'once' AND hr.is_completed = TRUE)
    LOOP
        v_tz := COALESCE(NULLIF(trim(v_rem.timezone), ''), 'Asia/Jakarta');
        v_today_local := (NOW() AT TIME ZONE v_tz)::DATE;
        -- Horizon ditambah 7 hari agar offset H-7 untuk jadwal 7 hari lagi ikut terjawal
        v_window_end := v_today_local + v_horizon + 7;

        v_day_before_time := make_time(
            GREATEST(0, LEAST(23, COALESCE(v_rem.day_before_hour, 19))),
            GREATEST(0, LEAST(59, COALESCE(v_rem.day_before_minute, 0))),
            0
        );

        -- Iterasi tanggal occurrence valid mulai dari >= start_date
        IF v_rem.frequency = 'once' THEN
            v_occ_date := v_rem.start_date;
            IF v_occ_date <= v_window_end THEN
                FOR v_offset IN
                    SELECT DISTINCT elem
                    FROM jsonb_array_elements_text(
                        CASE
                            WHEN jsonb_typeof(v_rem.notification_offsets) = 'array'
                                 AND jsonb_array_length(v_rem.notification_offsets) > 0
                            THEN v_rem.notification_offsets
                            ELSE '["at_time"]'::jsonb
                        END
                    ) AS t(elem)
                LOOP
                    v_fire_ts := NULL;
                    v_days_before := CASE v_offset
                        WHEN 'h_minus_1' THEN 1
                        WHEN 'h_minus_2' THEN 2
                        WHEN 'h_minus_7' THEN 7
                        ELSE NULL
                    END;
                    v_mins_before := CASE v_offset
                        WHEN 'at_time' THEN 0
                        WHEN 'before_15m' THEN 15
                        WHEN 'before_30m' THEN 30
                        WHEN 'before_1h' THEN 60
                        WHEN 'custom' THEN v_rem.custom_offset_minutes
                        ELSE NULL
                    END;

                    IF v_days_before IS NOT NULL THEN
                        v_fire_ts := ((v_occ_date - v_days_before) + v_day_before_time) AT TIME ZONE v_tz;
                    ELSIF v_mins_before IS NOT NULL AND v_mins_before >= 0 THEN
                        v_base_ts := (v_occ_date + v_rem.reminder_time) AT TIME ZONE v_tz;
                        v_fire_ts := v_base_ts - make_interval(mins => v_mins_before);
                    END IF;

                    -- Jangan jadwalkan offset yang sudah lewat > 15 menit lalu
                    IF v_fire_ts IS NOT NULL AND v_fire_ts >= (NOW() - INTERVAL '15 minutes') THEN
                        INSERT INTO public.health_reminder_dispatch_jobs (
                            reminder_id,
                            schedule_version,
                            occurrence_date,
                            offset_key,
                            scheduled_for,
                            status
                        ) VALUES (
                            v_rem.id,
                            v_rem.schedule_version,
                            v_occ_date,
                            v_offset,
                            v_fire_ts,
                            'pending'
                        )
                        ON CONFLICT (reminder_id, schedule_version, occurrence_date, offset_key)
                        DO NOTHING;

                        GET DIAGNOSTICS v_row_count = ROW_COUNT;
                        v_inserted := v_inserted + v_row_count;
                    END IF;
                END LOOP;
            END IF;
        ELSE
            -- Recurring: daily atau weekly, WAJIB mulai >= v_rem.start_date
            v_occ_date := GREATEST(v_rem.start_date, v_today_local);
            WHILE v_occ_date <= v_window_end LOOP
                IF (v_rem.end_date IS NULL OR v_occ_date <= v_rem.end_date)
                   AND (
                       v_rem.frequency = 'daily'
                       OR (
                           v_rem.frequency = 'weekly'
                           AND EXTRACT(DOW FROM v_occ_date) = EXTRACT(DOW FROM v_rem.start_date)
                       )
                   ) THEN
                    FOR v_offset IN
                        SELECT DISTINCT elem
                        FROM jsonb_array_elements_text(
                            CASE
                                WHEN jsonb_typeof(v_rem.notification_offsets) = 'array'
                                     AND jsonb_array_length(v_rem.notification_offsets) > 0
                                THEN v_rem.notification_offsets
                                ELSE '["at_time"]'::jsonb
                            END
                        ) AS t(elem)
                    LOOP
                        v_fire_ts := NULL;
                        v_days_before := CASE v_offset
                            WHEN 'h_minus_1' THEN 1
                            WHEN 'h_minus_2' THEN 2
                            WHEN 'h_minus_7' THEN 7
                            ELSE NULL
                        END;
                        v_mins_before := CASE v_offset
                            WHEN 'at_time' THEN 0
                            WHEN 'before_15m' THEN 15
                            WHEN 'before_30m' THEN 30
                            WHEN 'before_1h' THEN 60
                            WHEN 'custom' THEN v_rem.custom_offset_minutes
                            ELSE NULL
                        END;

                        -- Untuk daily, abaikan offset berbasis hari (H-1/H-2/H-7)
                        IF v_rem.frequency = 'daily' AND v_days_before IS NOT NULL THEN
                            CONTINUE;
                        END IF;

                        IF v_days_before IS NOT NULL THEN
                            v_fire_ts := ((v_occ_date - v_days_before) + v_day_before_time) AT TIME ZONE v_tz;
                        ELSIF v_mins_before IS NOT NULL AND v_mins_before >= 0 THEN
                            v_base_ts := (v_occ_date + v_rem.reminder_time) AT TIME ZONE v_tz;
                            v_fire_ts := v_base_ts - make_interval(mins => v_mins_before);
                        END IF;

                        -- Hanya masukkan job dalam jendela horizon aktif dan tidak sudah lewat > 15 menit
                        IF v_fire_ts IS NOT NULL
                           AND v_fire_ts >= (NOW() - INTERVAL '15 minutes')
                           AND v_fire_ts <= (NOW() + make_interval(days => v_horizon)) THEN
                            INSERT INTO public.health_reminder_dispatch_jobs (
                                reminder_id,
                                schedule_version,
                                occurrence_date,
                                offset_key,
                                scheduled_for,
                                status
                            ) VALUES (
                                v_rem.id,
                                v_rem.schedule_version,
                                v_occ_date,
                                v_offset,
                                v_fire_ts,
                                'pending'
                            )
                            ON CONFLICT (reminder_id, schedule_version, occurrence_date, offset_key)
                            DO NOTHING;

                            GET DIAGNOSTICS v_row_count = ROW_COUNT;
                            v_inserted := v_inserted + v_row_count;
                        END IF;
                    END LOOP;
                END IF;

                v_occ_date := v_occ_date + 1;
            END LOOP;
        END IF;
    END LOOP;

    RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.materialize_health_reminder_jobs(UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.materialize_health_reminder_jobs(UUID, INTEGER) TO service_role;

-- 5.2 Trigger otomatis materialisasi/pembatalan job saat health_reminders dibuat atau diubah
CREATE OR REPLACE FUNCTION public.sync_health_reminder_jobs_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public.materialize_health_reminder_jobs(NEW.id, 8);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_health_reminder_jobs
    ON public.health_reminders;
CREATE TRIGGER trg_sync_health_reminder_jobs
    AFTER INSERT OR UPDATE OF
        scope, recipient_mode, family_id, is_active, is_completed,
        start_date, end_date, reminder_time, frequency,
        notification_offsets, day_before_hour, day_before_minute,
        custom_offset_minutes, timezone, schedule_version
    ON public.health_reminders
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_health_reminder_jobs_trigger();

-- 5.3 Atomic Claim untuk Scheduler (FOR UPDATE SKIP LOCKED — aman jika 2 scheduler jalan bersamaan)
CREATE OR REPLACE FUNCTION public.claim_due_health_reminder_jobs(
    p_worker_id TEXT,
    p_limit INTEGER DEFAULT 50,
    p_stale_lock_minutes INTEGER DEFAULT 5
)
RETURNS SETOF public.health_reminder_dispatch_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
    v_stale_mins INTEGER := GREATEST(1, LEAST(COALESCE(p_stale_lock_minutes, 5), 60));
BEGIN
    RETURN QUERY
    WITH due_jobs AS (
        SELECT j.id
        FROM public.health_reminder_dispatch_jobs j
        WHERE (
            (j.status = 'pending' AND j.scheduled_for <= NOW())
            OR (j.status = 'retry' AND COALESCE(j.next_retry_at, j.scheduled_for) <= NOW() AND j.attempt_count < j.max_attempts)
            OR (j.status = 'processing' AND j.locked_at IS NOT NULL AND j.locked_at < (NOW() - make_interval(mins => v_stale_mins)) AND j.attempt_count < j.max_attempts)
        )
        ORDER BY j.scheduled_for ASC
        LIMIT v_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.health_reminder_dispatch_jobs target
    SET status = 'processing',
        attempt_count = target.attempt_count + 1,
        locked_at = NOW(),
        locked_by = LEFT(COALESCE(NULLIF(trim(p_worker_id), ''), 'scheduler'), 80),
        updated_at = NOW()
    FROM due_jobs
    WHERE target.id = due_jobs.id
    RETURNING target.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_due_health_reminder_jobs(TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_due_health_reminder_jobs(TEXT, INTEGER, INTEGER) TO service_role;

-- =============================================================================
-- BAGIAN 6: RPC AMAN UNTUK MENANDAI SELESAI PER PENERIMA (TANPA BUKA UPDATE BEBAS)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.toggle_health_reminder_completion(
    p_reminder_id UUID,
    p_occurrence_date DATE DEFAULT NULL
)
RETURNS TABLE (
    reminder_id UUID,
    user_id UUID,
    occurrence_date DATE,
    is_completed BOOLEAN,
    completed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_rem public.health_reminders;
    v_target_date DATE;
    v_currently_done BOOLEAN := FALSE;
    v_next_done BOOLEAN;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    SELECT * INTO v_rem
    FROM public.health_reminders hr
    WHERE hr.id = p_reminder_id;

    IF v_rem.id IS NULL THEN
        RAISE EXCEPTION 'Pengingat kesehatan tidak ditemukan.';
    END IF;

    -- Validasi otorisasi ketat:
    -- - Pengingat pribadi: hanya pembuat.
    -- - Pengingat keluarga: pembuat (yang masih aktif di grup) atau penerima yang sah.
    IF v_rem.scope = 'personal' THEN
        IF v_rem.user_id <> v_uid THEN
            RAISE EXCEPTION 'Anda tidak memiliki izin untuk mengubah status pengingat pribadi ini.';
        END IF;
    ELSE
        IF NOT (
            public.is_health_reminder_creator(v_rem.id)
            OR public.is_health_reminder_recipient(v_rem.id, v_uid)
        ) THEN
            RAISE EXCEPTION 'Anda bukan penerima atau pembuat yang berwenang menandai pengingat keluarga ini.';
        END IF;
    END IF;

    IF v_rem.frequency = 'once' THEN
        v_target_date := v_rem.start_date;
    ELSE
        v_target_date := COALESCE(
            p_occurrence_date,
            (v_now AT TIME ZONE COALESCE(NULLIF(trim(v_rem.timezone), ''), 'Asia/Jakarta'))::DATE
        );
    END IF;

    SELECT hrc.is_completed INTO v_currently_done
    FROM public.health_reminder_completions hrc
    WHERE hrc.reminder_id = v_rem.id
      AND hrc.user_id = v_uid
      AND hrc.occurrence_date = v_target_date;

    -- Kompatibilitas dengan kolom lama pada pengingat personal
    IF v_currently_done IS NULL AND v_rem.scope = 'personal' THEN
        IF v_rem.frequency = 'once' THEN
            v_currently_done := COALESCE(v_rem.is_completed, FALSE);
        ELSE
            v_currently_done := (v_rem.last_completed_date = v_target_date);
        END IF;
    END IF;

    v_next_done := NOT COALESCE(v_currently_done, FALSE);

    INSERT INTO public.health_reminder_completions (
        reminder_id,
        user_id,
        occurrence_date,
        is_completed,
        completed_at
    ) VALUES (
        v_rem.id,
        v_uid,
        v_target_date,
        v_next_done,
        CASE WHEN v_next_done THEN v_now ELSE NULL END
    )
    ON CONFLICT ON CONSTRAINT uq_health_reminder_completions_unique
    DO UPDATE SET
        is_completed = EXCLUDED.is_completed,
        completed_at = EXCLUDED.completed_at,
        updated_at = v_now;

    -- Untuk pengingat pribadi, sinkronkan juga kolom legacy agar kompatibel dengan klien versi lama
    IF v_rem.scope = 'personal' THEN
        UPDATE public.health_reminders
        SET is_completed = CASE WHEN frequency = 'once' THEN v_next_done ELSE FALSE END,
            completed_at = CASE WHEN v_next_done THEN v_now ELSE NULL END,
            last_completed_date = CASE WHEN v_next_done THEN v_target_date ELSE NULL END,
            updated_at = v_now
        WHERE id = v_rem.id;
    END IF;

    RETURN QUERY
    SELECT
        v_rem.id,
        v_uid,
        v_target_date,
        v_next_done,
        CASE WHEN v_next_done THEN v_now ELSE NULL END;
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_health_reminder_completion(UUID, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_health_reminder_completion(UUID, DATE) TO authenticated;

-- =============================================================================
-- BAGIAN 7: KEBIJAKAN ROW LEVEL SECURITY (RLS) KETAT
--           (MEMPERBAIKI BUG ASIMETRIS UPDATE vs DELETE PADA MIGRATION 07)
-- =============================================================================

-- 7.1 RLS public.health_reminders
ALTER TABLE public.health_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "health_reminders_select_family" ON public.health_reminders;
DROP POLICY IF EXISTS "health_reminders_select_v2" ON public.health_reminders;
CREATE POLICY "health_reminders_select_v2"
ON public.health_reminders
FOR SELECT
TO authenticated
USING (
    (scope = 'personal' AND user_id = auth.uid())
    OR (
        scope = 'family'
        AND family_id IS NOT NULL
        AND public.is_user_active_in_family(family_id, auth.uid())
    )
);

DROP POLICY IF EXISTS "health_reminders_insert_family" ON public.health_reminders;
DROP POLICY IF EXISTS "health_reminders_insert_v2" ON public.health_reminders;
CREATE POLICY "health_reminders_insert_v2"
ON public.health_reminders
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = auth.uid()
    AND (
        (scope = 'personal' AND recipient_mode = 'self' AND family_id IS NULL)
        OR (
            scope = 'family'
            AND recipient_mode IN ('selected', 'all')
            AND family_id IS NOT NULL
            AND public.is_user_active_in_family(family_id, auth.uid())
        )
    )
    AND (
        family_member_id IS NULL
        OR public.can_access_member_data(family_member_id)
    )
);

-- Hanya PEMBUAT yang boleh mengubah jadwal/judul/cakupan/penerima/status aktif pengingat
DROP POLICY IF EXISTS "health_reminders_update_family" ON public.health_reminders;
DROP POLICY IF EXISTS "health_reminders_update_v2" ON public.health_reminders;
CREATE POLICY "health_reminders_update_v2"
ON public.health_reminders
FOR UPDATE
TO authenticated
USING (
    user_id = auth.uid()
    AND (
        scope = 'personal'
        OR (
            scope = 'family'
            AND family_id IS NOT NULL
            AND public.is_user_active_in_family(family_id, auth.uid())
        )
    )
)
WITH CHECK (
    user_id = auth.uid()
    AND (
        (scope = 'personal' AND recipient_mode = 'self' AND family_id IS NULL)
        OR (
            scope = 'family'
            AND recipient_mode IN ('selected', 'all')
            AND family_id IS NOT NULL
            AND public.is_user_active_in_family(family_id, auth.uid())
        )
    )
    AND (
        family_member_id IS NULL
        OR public.can_access_member_data(family_member_id)
    )
);

-- Hanya PEMBUAT yang boleh menghapus pengingat (memperbaiki celah anggota lain bisa DELETE)
DROP POLICY IF EXISTS "health_reminders_delete_family" ON public.health_reminders;
DROP POLICY IF EXISTS "health_reminders_delete_v2" ON public.health_reminders;
CREATE POLICY "health_reminders_delete_v2"
ON public.health_reminders
FOR DELETE
TO authenticated
USING (
    user_id = auth.uid()
    AND (
        scope = 'personal'
        OR (
            scope = 'family'
            AND family_id IS NOT NULL
            AND public.is_user_active_in_family(family_id, auth.uid())
        )
    )
);

-- 7.2 RLS public.health_reminder_recipients
ALTER TABLE public.health_reminder_recipients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hrr_select_policy" ON public.health_reminder_recipients;
CREATE POLICY "hrr_select_policy"
ON public.health_reminder_recipients
FOR SELECT
TO authenticated
USING (
    public.can_view_health_reminder(reminder_id)
);

DROP POLICY IF EXISTS "hrr_insert_creator_only" ON public.health_reminder_recipients;
CREATE POLICY "hrr_insert_creator_only"
ON public.health_reminder_recipients
FOR INSERT
TO authenticated
WITH CHECK (
    public.is_health_reminder_creator(reminder_id)
    AND EXISTS (
        SELECT 1
        FROM public.health_reminders hr
        WHERE hr.id = reminder_id
          AND hr.scope = 'family'
          AND public.is_user_active_in_family(hr.family_id, recipient_user_id)
    )
);

DROP POLICY IF EXISTS "hrr_delete_creator_only" ON public.health_reminder_recipients;
CREATE POLICY "hrr_delete_creator_only"
ON public.health_reminder_recipients
FOR DELETE
TO authenticated
USING (
    public.is_health_reminder_creator(reminder_id)
);

-- 7.3 RLS public.health_reminder_completions
ALTER TABLE public.health_reminder_completions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hrc_select_policy" ON public.health_reminder_completions;
CREATE POLICY "hrc_select_policy"
ON public.health_reminder_completions
FOR SELECT
TO authenticated
USING (
    public.can_view_health_reminder(reminder_id)
);

DROP POLICY IF EXISTS "hrc_insert_own_authorized" ON public.health_reminder_completions;
CREATE POLICY "hrc_insert_own_authorized"
ON public.health_reminder_completions
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = auth.uid()
    AND (
        public.is_health_reminder_creator(reminder_id)
        OR public.is_health_reminder_recipient(reminder_id, auth.uid())
    )
);

DROP POLICY IF EXISTS "hrc_update_own_authorized" ON public.health_reminder_completions;
CREATE POLICY "hrc_update_own_authorized"
ON public.health_reminder_completions
FOR UPDATE
TO authenticated
USING (
    user_id = auth.uid()
    AND (
        public.is_health_reminder_creator(reminder_id)
        OR public.is_health_reminder_recipient(reminder_id, auth.uid())
    )
)
WITH CHECK (
    user_id = auth.uid()
);

-- 7.4 RLS public.health_reminder_dispatch_jobs (Hanya diakses server/service_role)
ALTER TABLE public.health_reminder_dispatch_jobs ENABLE ROW LEVEL SECURITY;

-- 7.5 RLS public.health_reminder_notification_logs (Baca terbatas untuk pengirim & penerima)
ALTER TABLE public.health_reminder_notification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hr_notif_logs_select_own" ON public.health_reminder_notification_logs;
CREATE POLICY "hr_notif_logs_select_own"
ON public.health_reminder_notification_logs
FOR SELECT
TO authenticated
USING (
    sender_user_id = auth.uid()
    OR recipient_user_id = auth.uid()
);

-- =============================================================================
-- BAGIAN 8: PUBLIKASI SUPABASE REALTIME (AMAN & IDEMPOTENT)
-- =============================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'health_reminders'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.health_reminders;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'health_reminder_recipients'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.health_reminder_recipients;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'health_reminder_completions'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.health_reminder_completions;
        END IF;
    END IF;
END $$;
