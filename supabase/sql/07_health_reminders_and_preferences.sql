-- =============================================================================
-- CareFam — Migration 07: Health Reminders Enhancement & Notification Preferences
-- Berkas: supabase/sql/07_health_reminders_and_preferences.sql
-- Sifat: Idempotent & Non-Destructive (aman dijalankan ulang tanpa merusak data lama)
-- =============================================================================

-- =============================================================================
-- BAGIAN 1: PERLUASAN TABEL public.health_reminders (NON-DESTRUCTIVE)
-- =============================================================================

-- 1.1 Tambahkan kolom pendukung pengingat pribadi bila belum ada
ALTER TABLE public.health_reminders
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS is_completed BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_completed_date DATE;

-- 1.2 Izinkan pengingat pribadi tanpa wajib terikat anggota keluarga tertentu
ALTER TABLE public.health_reminders
    ALTER COLUMN family_member_id DROP NOT NULL;

-- 1.3 Backfill user_id untuk data lama dari pemilik keluarga (families.created_by)
UPDATE public.health_reminders hr
SET user_id = f.created_by
FROM public.family_members fm
JOIN public.families f ON fm.family_id = f.id
WHERE hr.family_member_id = fm.id
  AND hr.user_id IS NULL;

-- 1.4 Perluas constraint kategori (mempertahankan kategori lama + menambah kategori baru)
ALTER TABLE public.health_reminders
    DROP CONSTRAINT IF EXISTS chk_health_reminders_type;

ALTER TABLE public.health_reminders
    ADD CONSTRAINT chk_health_reminders_type CHECK (
        reminder_type IN (
            'medication',
            'vitamin',
            'routine_check',
            'doctor_visit',
            'immunization',
            'other'
        )
    );

-- 1.5 Pastikan indeks performa tersedia
CREATE INDEX IF NOT EXISTS idx_health_reminders_user_id
    ON public.health_reminders (user_id);

CREATE INDEX IF NOT EXISTS idx_health_reminders_start_date_time
    ON public.health_reminders (start_date, reminder_time);

-- 1.6 Perbarui RLS public.health_reminders (isolasi ketat per kepemilikan akun & keluarga)
ALTER TABLE public.health_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "health_reminders_select_family" ON public.health_reminders;
CREATE POLICY "health_reminders_select_family" ON public.health_reminders
    FOR SELECT
    USING (
        user_id = auth.uid()
        OR (
            family_member_id IS NOT NULL
            AND public.can_access_member_data(family_member_id)
        )
    );

DROP POLICY IF EXISTS "health_reminders_insert_family" ON public.health_reminders;
CREATE POLICY "health_reminders_insert_family" ON public.health_reminders
    FOR INSERT
    WITH CHECK (
        (user_id IS NULL OR user_id = auth.uid())
        AND (
            family_member_id IS NULL
            OR public.can_access_member_data(family_member_id)
        )
    );

DROP POLICY IF EXISTS "health_reminders_update_family" ON public.health_reminders;
CREATE POLICY "health_reminders_update_family" ON public.health_reminders
    FOR UPDATE
    USING (
        user_id = auth.uid()
        OR (
            family_member_id IS NOT NULL
            AND public.can_access_member_data(family_member_id)
        )
    )
    WITH CHECK (
        (user_id IS NULL OR user_id = auth.uid())
        AND (
            family_member_id IS NULL
            OR public.can_access_member_data(family_member_id)
        )
    );

DROP POLICY IF EXISTS "health_reminders_delete_family" ON public.health_reminders;
CREATE POLICY "health_reminders_delete_family" ON public.health_reminders
    FOR DELETE
    USING (
        user_id = auth.uid()
        OR (
            family_member_id IS NOT NULL
            AND public.can_access_member_data(family_member_id)
        )
    );

-- =============================================================================
-- BAGIAN 2: TABEL PENGATURAN SMART DAILY REMINDER & NOTIFIKASI PER PENGGUNA
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.user_notification_preferences (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    morning_checkin_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    morning_checkin_hour SMALLINT NOT NULL DEFAULT 7 CHECK (morning_checkin_hour BETWEEN 0 AND 23),
    morning_checkin_minute SMALLINT NOT NULL DEFAULT 0 CHECK (morning_checkin_minute BETWEEN 0 AND 59),
    daily_check_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    daily_check_hour SMALLINT NOT NULL DEFAULT 17 CHECK (daily_check_hour BETWEEN 0 AND 23),
    daily_check_minute SMALLINT NOT NULL DEFAULT 0 CHECK (daily_check_minute BETWEEN 0 AND 59),
    evening_reminder_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    evening_reminder_hour SMALLINT NOT NULL DEFAULT 20 CHECK (evening_reminder_hour BETWEEN 0 AND 23),
    evening_reminder_minute SMALLINT NOT NULL DEFAULT 0 CHECK (evening_reminder_minute BETWEEN 0 AND 59),
    weekly_checkin_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    weekly_checkin_weekday SMALLINT NOT NULL DEFAULT 1 CHECK (weekly_checkin_weekday BETWEEN 1 AND 7),
    weekly_checkin_hour SMALLINT NOT NULL DEFAULT 19 CHECK (weekly_checkin_hour BETWEEN 0 AND 23),
    weekly_checkin_minute SMALLINT NOT NULL DEFAULT 0 CHECK (weekly_checkin_minute BETWEEN 0 AND 59),
    education_updates_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    medical_record_updates_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_checkin_date DATE,
    expo_push_token TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.user_notification_preferences IS
'Preferensi CareFam Smart Daily Reminder dan notifikasi berbasis sistem per akun pengguna.';

-- Trigger updated_at menggunakan fungsi generik yang sudah ada di skema utama
DROP TRIGGER IF EXISTS trg_user_notification_preferences_updated_at
    ON public.user_notification_preferences;
CREATE TRIGGER trg_user_notification_preferences_updated_at
    BEFORE UPDATE ON public.user_notification_preferences
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- RLS ketat: pengguna hanya dapat membaca & mengubah preferensinya sendiri
ALTER TABLE public.user_notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_notification_prefs_select_own"
    ON public.user_notification_preferences;
CREATE POLICY "user_notification_prefs_select_own"
    ON public.user_notification_preferences
    FOR SELECT
    USING (user_id = auth.uid());

DROP POLICY IF EXISTS "user_notification_prefs_insert_own"
    ON public.user_notification_preferences;
CREATE POLICY "user_notification_prefs_insert_own"
    ON public.user_notification_preferences
    FOR INSERT
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "user_notification_prefs_update_own"
    ON public.user_notification_preferences;
CREATE POLICY "user_notification_prefs_update_own"
    ON public.user_notification_preferences
    FOR UPDATE
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "user_notification_prefs_delete_own"
    ON public.user_notification_preferences;
CREATE POLICY "user_notification_prefs_delete_own"
    ON public.user_notification_preferences
    FOR DELETE
    USING (user_id = auth.uid());
