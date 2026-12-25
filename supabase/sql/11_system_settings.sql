-- =============================================================================
-- CareFam — Migration 11: System Settings & Audit Log Integration
-- Berkas: supabase/sql/11_system_settings.sql
-- Sifat: Idempotent & Non-Destructive (tidak menghapus data lama)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.system_settings (
    id VARCHAR(32) PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
    app_name VARCHAR(80) NOT NULL DEFAULT 'CareFam' CHECK (length(trim(app_name)) > 0),
    maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
    maintenance_message TEXT NOT NULL DEFAULT 'Sistem sedang menjalani pemeliharaan berkala. Beberapa fitur mungkin terbatas sementara.',
    system_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    education_push_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    smart_reminder_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    sos_global_simulation_mode BOOLEAN NOT NULL DEFAULT FALSE,
    sos_allow_family_push BOOLEAN NOT NULL DEFAULT TRUE,
    max_attachment_mb SMALLINT NOT NULL DEFAULT 10 CHECK (max_attachment_mb BETWEEN 1 AND 25),
    updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.system_settings IS
'Pengaturan sistem global CareFam yang dikelola Administrator dan memengaruhi perilaku aplikasi secara nyata.';

-- Seed konfigurasi default tunggal bila belum ada
INSERT INTO public.system_settings (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;

-- Trigger updated_at otomatis
DROP TRIGGER IF EXISTS trg_system_settings_updated_at ON public.system_settings;
CREATE TRIGGER trg_system_settings_updated_at
    BEFORE UPDATE ON public.system_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- Trigger pencatatan perubahan penting ke public.audit_logs secara otomatis
CREATE OR REPLACE FUNCTION public.log_system_settings_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF (
        OLD.app_name IS DISTINCT FROM NEW.app_name OR
        OLD.maintenance_mode IS DISTINCT FROM NEW.maintenance_mode OR
        OLD.maintenance_message IS DISTINCT FROM NEW.maintenance_message OR
        OLD.system_notifications_enabled IS DISTINCT FROM NEW.system_notifications_enabled OR
        OLD.education_push_enabled IS DISTINCT FROM NEW.education_push_enabled OR
        OLD.smart_reminder_enabled IS DISTINCT FROM NEW.smart_reminder_enabled OR
        OLD.sos_global_simulation_mode IS DISTINCT FROM NEW.sos_global_simulation_mode OR
        OLD.sos_allow_family_push IS DISTINCT FROM NEW.sos_allow_family_push OR
        OLD.max_attachment_mb IS DISTINCT FROM NEW.max_attachment_mb
    ) THEN
        INSERT INTO public.audit_logs (user_id, action, entity_name, details)
        VALUES (
            COALESCE(NEW.updated_by, auth.uid()),
            'UPDATE_SYSTEM_SETTINGS',
            'system_settings',
            jsonb_build_object(
                'before', jsonb_build_object(
                    'app_name', OLD.app_name,
                    'maintenance_mode', OLD.maintenance_mode,
                    'system_notifications_enabled', OLD.system_notifications_enabled,
                    'education_push_enabled', OLD.education_push_enabled,
                    'smart_reminder_enabled', OLD.smart_reminder_enabled,
                    'sos_global_simulation_mode', OLD.sos_global_simulation_mode,
                    'sos_allow_family_push', OLD.sos_allow_family_push,
                    'max_attachment_mb', OLD.max_attachment_mb
                ),
                'after', jsonb_build_object(
                    'app_name', NEW.app_name,
                    'maintenance_mode', NEW.maintenance_mode,
                    'system_notifications_enabled', NEW.system_notifications_enabled,
                    'education_push_enabled', NEW.education_push_enabled,
                    'smart_reminder_enabled', NEW.smart_reminder_enabled,
                    'sos_global_simulation_mode', NEW.sos_global_simulation_mode,
                    'sos_allow_family_push', NEW.sos_allow_family_push,
                    'max_attachment_mb', NEW.max_attachment_mb
                )
            )
        );
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_system_settings_changes ON public.system_settings;
CREATE TRIGGER trg_log_system_settings_changes
    AFTER UPDATE ON public.system_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.log_system_settings_changes();

-- RLS ketat: semua pengguna terotentikasi boleh membaca pengaturan aktif, hanya Admin yang boleh mengubah
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "system_settings_select_authenticated" ON public.system_settings;
CREATE POLICY "system_settings_select_authenticated"
ON public.system_settings
FOR SELECT
TO authenticated
USING (true);

DROP POLICY IF EXISTS "system_settings_insert_admin" ON public.system_settings;
CREATE POLICY "system_settings_insert_admin"
ON public.system_settings
FOR INSERT
TO authenticated
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "system_settings_update_admin" ON public.system_settings;
CREATE POLICY "system_settings_update_admin"
ON public.system_settings
FOR UPDATE
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "system_settings_delete_deny" ON public.system_settings;
CREATE POLICY "system_settings_delete_deny"
ON public.system_settings
FOR DELETE
TO authenticated
USING (false);
