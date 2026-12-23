-- =============================================================================
-- CareFam — Migration 08: Pre-Schedule Notification Offsets, Calendar Metadata,
--           & Emergency SOS Family Notification Preferences
-- Berkas: supabase/sql/08_calendar_offsets_and_sos_enhancement.sql
-- Sifat: Idempotent & Non-Destructive (mempertahankan seluruh data & tabel lama)
-- =============================================================================

-- =============================================================================
-- BAGIAN 1: NOTIFIKASI SEBELUM JADWAL PADA public.health_reminders
-- =============================================================================

ALTER TABLE public.health_reminders
    ADD COLUMN IF NOT EXISTS notification_offsets JSONB NOT NULL DEFAULT '["at_time"]'::jsonb,
    ADD COLUMN IF NOT EXISTS day_before_hour SMALLINT NOT NULL DEFAULT 19
        CHECK (day_before_hour BETWEEN 0 AND 23),
    ADD COLUMN IF NOT EXISTS day_before_minute SMALLINT NOT NULL DEFAULT 0
        CHECK (day_before_minute BETWEEN 0 AND 59),
    ADD COLUMN IF NOT EXISTS custom_offset_minutes INTEGER
        CHECK (
            custom_offset_minutes IS NULL
            OR (custom_offset_minutes >= 1 AND custom_offset_minutes <= 43200)
        );

COMMENT ON COLUMN public.health_reminders.notification_offsets IS
'Daftar kunci waktu pemberitahuan sebelum jadwal (at_time, before_15m, before_30m, before_1h, h_minus_1, h_minus_2, h_minus_7, custom).';

COMMENT ON COLUMN public.health_reminders.day_before_hour IS
'Jam (0-23) lokal pengguna untuk pemberitahuan H-1, H-2, atau H-7.';

COMMENT ON COLUMN public.health_reminders.day_before_minute IS
'Menit (0-59) lokal pengguna untuk pemberitahuan H-1, H-2, atau H-7.';

COMMENT ON COLUMN public.health_reminders.custom_offset_minutes IS
'Jumlah menit sebelum jadwal untuk opsi waktu pemberitahuan khusus.';

-- =============================================================================
-- BAGIAN 2: PREFERENSI PENERIMA SOS & CONSENT PADA public.user_notification_preferences
-- =============================================================================

ALTER TABLE public.user_notification_preferences
    ADD COLUMN IF NOT EXISTS sos_primary_contact_member_id UUID
        REFERENCES public.family_members(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS sos_recipient_member_ids UUID[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS sos_selected_hospital_id UUID
        REFERENCES public.hospitals(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS sos_notifications_consent BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS sos_test_mode BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN public.user_notification_preferences.sos_primary_contact_member_id IS
'Anggota keluarga yang dipilih pengguna sebagai kontak darurat utama Emergency SOS.';

COMMENT ON COLUMN public.user_notification_preferences.sos_recipient_member_ids IS
'Daftar ID family_members yang dipilih sebagai penerima notifikasi darurat SOS.';

COMMENT ON COLUMN public.user_notification_preferences.sos_selected_hospital_id IS
'ID fasilitas kesehatan (tabel public.hospitals) yang dipilih sebagai tujuan simulasi SOS.';

COMMENT ON COLUMN public.user_notification_preferences.sos_notifications_consent IS
'Persetujuan eksplisit (opt-in) pemilik akun untuk menerima notifikasi push darurat dari anggota keluarga terverifikasi.';

COMMENT ON COLUMN public.user_notification_preferences.sos_test_mode IS
'Mode Pengujian Emergency SOS (true = aman tanpa dialer & tanpa kirim push nyata).';

-- =============================================================================
-- BAGIAN 3: PERLUASAN NON-DESTRUCTIVE PADA public.sos_requests
-- =============================================================================

ALTER TABLE public.sos_requests
    ADD COLUMN IF NOT EXISTS is_test_mode BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS selected_hospital_id UUID
        REFERENCES public.hospitals(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS selected_hospital_name VARCHAR(200),
    ADD COLUMN IF NOT EXISTS primary_contact_name VARCHAR(150),
    ADD COLUMN IF NOT EXISTS notified_family_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS notified_user_ids UUID[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS family_responses JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_sos_notified_user_ids
    ON public.sos_requests USING GIN (notified_user_ids);

-- Perluas SELECT policy agar anggota keluarga terverifikasi yang masuk daftar
-- notified_user_ids dapat membaca status & merespons kejadian SOS keluarganya.
DROP POLICY IF EXISTS "sos_requests_select_policy" ON public.sos_requests;
CREATE POLICY "sos_requests_select_policy"
ON public.sos_requests
FOR SELECT
TO authenticated
USING (
    public.is_admin()
    OR auth.uid() = user_id
    OR (auth.uid() = ANY(notified_user_ids))
);

-- =============================================================================
-- BAGIAN 4: FUNGSI RPC AMAN UNTUK VERIFIKASI PENERIMA & RESPONS SOS KELUARGA
-- =============================================================================

-- 4.1 Memeriksa status verifikasi akun CareFam, persetujuan (consent), dan ketersediaan
--     token push bagi anggota keluarga milik pengguna aktif TANPA membocorkan nilai token.
CREATE OR REPLACE FUNCTION public.get_family_sos_recipient_status(
    p_member_ids UUID[]
)
RETURNS TABLE (
    member_id UUID,
    linked_user_id UUID,
    has_verified_account BOOLEAN,
    has_consent BOOLEAN,
    has_push_token BOOLEAN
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
        (fm.user_id IS NOT NULL AND fm.user_id <> auth.uid()) AS has_verified_account,
        COALESCE(unp.sos_notifications_consent, FALSE) AS has_consent,
        (
            unp.expo_push_token IS NOT NULL
            AND unp.expo_push_token LIKE 'ExponentPushToken[%'
        ) AS has_push_token
    FROM public.family_members fm
    JOIN public.families f ON f.id = fm.family_id
    LEFT JOIN public.user_notification_preferences unp ON unp.user_id = fm.user_id
    WHERE fm.id = ANY(p_member_ids)
      AND (
          f.created_by = auth.uid()
          OR public.can_access_member_data(fm.id)
      );
END;
$$;

REVOKE ALL ON FUNCTION public.get_family_sos_recipient_status(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_family_sos_recipient_status(UUID[]) TO authenticated;

-- 4.2 Memungkinkan pemilik SOS membatalkan atau menyelesaikan kejadian SOS miliknya sendiri
--     secara aman tanpa membuka izin UPDATE bebas terhadap kolom admin.
CREATE OR REPLACE FUNCTION public.update_own_sos_status(
    p_sos_id UUID,
    p_status VARCHAR
)
RETURNS public.sos_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_updated public.sos_requests;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    IF p_status NOT IN ('resolved', 'cancelled') THEN
        RAISE EXCEPTION 'Pengguna hanya dapat mengubah status SOS miliknya menjadi resolved atau cancelled.';
    END IF;

    UPDATE public.sos_requests
    SET
        status = p_status,
        resolved_at = CASE WHEN p_status = 'resolved' THEN NOW() ELSE resolved_at END,
        updated_at = NOW()
    WHERE id = p_sos_id
      AND user_id = auth.uid()
    RETURNING * INTO v_updated;

    IF v_updated.id IS NULL THEN
        RAISE EXCEPTION 'Kejadian SOS tidak ditemukan atau bukan milik akun Anda.';
    END IF;

    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.update_own_sos_status(UUID, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_own_sos_status(UUID, VARCHAR) TO authenticated;

-- 4.3 Memungkinkan anggota keluarga terverifikasi yang menerima SOS mencatat responsnya
CREATE OR REPLACE FUNCTION public.acknowledge_family_sos(
    p_sos_id UUID,
    p_response_note TEXT DEFAULT 'Sedang mengecek kondisi keluarga'
)
RETURNS public.sos_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_responder_name TEXT;
    v_entry JSONB;
    v_updated public.sos_requests;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    SELECT COALESCE(NULLIF(TRIM(full_name), ''), NULLIF(TRIM(callsign), ''), 'Anggota Keluarga')
    INTO v_responder_name
    FROM public.profiles
    WHERE id = auth.uid();

    v_entry := jsonb_build_object(
        'user_id', auth.uid(),
        'responder_name', COALESCE(v_responder_name, 'Anggota Keluarga'),
        'note', LEFT(COALESCE(NULLIF(TRIM(p_response_note), ''), 'Menerima peringatan SOS'), 160),
        'responded_at', NOW()
    );

    UPDATE public.sos_requests
    SET
        family_responses = COALESCE(family_responses, '[]'::jsonb) || jsonb_build_array(v_entry),
        status = CASE WHEN status = 'active' THEN 'responding' ELSE status END,
        updated_at = NOW()
    WHERE id = p_sos_id
      AND (auth.uid() = ANY(notified_user_ids) OR auth.uid() = user_id)
    RETURNING * INTO v_updated;

    IF v_updated.id IS NULL THEN
        RAISE EXCEPTION 'Anda tidak memiliki akses untuk merespons kejadian SOS ini.';
    END IF;

    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_family_sos(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acknowledge_family_sos(UUID, TEXT) TO authenticated;
