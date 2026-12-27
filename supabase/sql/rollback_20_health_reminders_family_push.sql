-- =============================================================================
-- CareFam — Prosedur Rollback Migration 20 & 21 (Non-Destructive terhadap Data Lama)
-- Berkas: supabase/sql/rollback_20_health_reminders_family_push.sql
--
-- Gunakan HANYA apabila perlu membatalkan Migration 20 / Scheduler 21.
-- Skrip ini TIDAK menghapus tabel `public.health_reminders` maupun data pengingat lama.
-- =============================================================================

-- 1. Hentikan pg_cron scheduler bila aktif
DO $$
BEGIN
    IF to_regclass('cron.job') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'carefam-health-reminder-dispatch') THEN
            PERFORM cron.unschedule('carefam-health-reminder-dispatch');
        END IF;
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'carefam-health-reminder-receipts') THEN
            PERFORM cron.unschedule('carefam-health-reminder-receipts');
        END IF;
    END IF;
END $$;

-- 2. Hapus trigger baru
DROP TRIGGER IF EXISTS trg_sync_health_reminder_jobs ON public.health_reminders;
DROP TRIGGER IF EXISTS trg_protect_health_reminders_integrity ON public.health_reminders;
DROP TRIGGER IF EXISTS trg_cleanup_reminder_recipients_on_member_leave ON public.family_members;

-- 3. Kembalikan RLS policy health_reminders ke kondisi aman (creator-only + family read)
DROP POLICY IF EXISTS "health_reminders_select_v2" ON public.health_reminders;
DROP POLICY IF EXISTS "health_reminders_insert_v2" ON public.health_reminders;
DROP POLICY IF EXISTS "health_reminders_update_v2" ON public.health_reminders;
DROP POLICY IF EXISTS "health_reminders_delete_v2" ON public.health_reminders;

CREATE POLICY "health_reminders_select_family" ON public.health_reminders
    FOR SELECT
    USING (
        user_id = auth.uid()
        OR (
            family_member_id IS NOT NULL
            AND public.can_access_member_data(family_member_id)
        )
    );

CREATE POLICY "health_reminders_insert_family" ON public.health_reminders
    FOR INSERT
    WITH CHECK (
        (user_id IS NULL OR user_id = auth.uid())
        AND (
            family_member_id IS NULL
            OR public.can_access_member_data(family_member_id)
        )
    );

CREATE POLICY "health_reminders_update_family" ON public.health_reminders
    FOR UPDATE
    USING (user_id = auth.uid())
    WITH CHECK (
        user_id = auth.uid()
        AND (
            family_member_id IS NULL
            OR public.can_access_member_data(family_member_id)
        )
    );

CREATE POLICY "health_reminders_delete_family" ON public.health_reminders
    FOR DELETE
    USING (user_id = auth.uid());

-- 4. Hapus fungsi & tabel baru (tabel health_reminders tetap utuh; kolom baru dibiarkan
--    atau dapat dihapus manual setelah klien OTA lama tidak lagi memakainya)
DROP FUNCTION IF EXISTS public.toggle_health_reminder_completion(UUID, DATE);
DROP FUNCTION IF EXISTS public.claim_due_health_reminder_jobs(TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.sync_health_reminder_jobs_trigger();
DROP FUNCTION IF EXISTS public.materialize_health_reminder_jobs(UUID, INTEGER);
DROP FUNCTION IF EXISTS public.cleanup_reminder_recipients_on_member_leave();
DROP FUNCTION IF EXISTS public.protect_health_reminders_integrity();
DROP FUNCTION IF EXISTS public.can_view_health_reminder(UUID);
DROP FUNCTION IF EXISTS public.is_health_reminder_recipient(UUID, UUID);
DROP FUNCTION IF EXISTS public.is_health_reminder_creator(UUID);
DROP FUNCTION IF EXISTS public.is_user_active_in_family(UUID, UUID);

DROP TABLE IF EXISTS public.health_reminder_notification_logs;
DROP TABLE IF EXISTS public.health_reminder_dispatch_jobs;
DROP TABLE IF EXISTS public.health_reminder_completions;
DROP TABLE IF EXISTS public.health_reminder_recipients;
