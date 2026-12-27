-- =============================================================================
-- CareFam — Migration 21 (Template Setup Scheduler): pg_cron + pg_net
--           untuk Pengiriman Remote Push Pengingat Kesehatan Keluarga
-- Berkas: supabase/sql/21_health_reminder_scheduler_setup.sql
--
-- PENTING:
-- 1. Jalankan file ini HANYA SETELAH:
--    a) Migration 20 berhasil dijalankan di Supabase SQL Editor.
--    b) Edge Function `send-health-reminder-push` berhasil di-deploy.
--    c) Secret `HEALTH_REMINDER_SCHEDULER_SECRET` sudah diset di Supabase Edge Function Secrets:
--       npx supabase secrets set HEALTH_REMINDER_SCHEDULER_SECRET="<RANDOM_LONG_SECRET>"
-- 2. Ganti placeholder <PROJECT_REF> dan <HEALTH_REMINDER_SCHEDULER_SECRET> sebelum eksekusi,
--    atau simpan secret di Supabase Vault (`vault.create_secret`) lalu baca via `vault.decrypted_secrets`.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Hapus jadwal lama bila pernah dibuat (idempotent)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'carefam-health-reminder-dispatch') THEN
        PERFORM cron.unschedule('carefam-health-reminder-dispatch');
    END IF;

    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'carefam-health-reminder-receipts') THEN
        PERFORM cron.unschedule('carefam-health-reminder-receipts');
    END IF;
END $$;

-- 1. Jalankan dispatcher pengingat keluarga setiap 1 menit (presisi 1 menit)
SELECT cron.schedule(
    'carefam-health-reminder-dispatch',
    '* * * * *',
    $$
    SELECT net.http_post(
        url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-health-reminder-push',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-scheduler-secret', '<HEALTH_REMINDER_SCHEDULER_SECRET>'
        ),
        body := jsonb_build_object(
            'action', 'dispatch_due',
            'limit', 50
        ),
        timeout_milliseconds := 25000
    );
    $$
);

-- 2. Periksa Expo Push Receipts setiap 15 menit (untuk membersihkan DeviceNotRegistered & audit)
SELECT cron.schedule(
    'carefam-health-reminder-receipts',
    '*/15 * * * *',
    $$
    SELECT net.http_post(
        url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-health-reminder-push',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-scheduler-secret', '<HEALTH_REMINDER_SCHEDULER_SECRET>'
        ),
        body := jsonb_build_object(
            'action', 'check_receipts',
            'limit', 100
        ),
        timeout_milliseconds := 25000
    );
    $$
);

-- Verifikasi job aktif:
-- SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname LIKE 'carefam-health-reminder%';
