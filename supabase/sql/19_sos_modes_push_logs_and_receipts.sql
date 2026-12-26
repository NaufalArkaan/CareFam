-- =============================================================================
-- CareFam — Migration 19: SOS Modes (Simulasi vs Uji Notifikasi Keluarga vs Aktif),
--           Multi-Device Push Token Lifecycle RPC, Push Delivery & Receipt Logs,
--           & Family Group SOS Synchronization
-- Berkas: supabase/sql/19_sos_modes_push_logs_and_receipts.sql
-- Dependensi Wajib: 01, 06, 07, 08, 11, 14, 16, 18 (jalankan sesuai urutan)
-- Sifat: Idempotent & Non-Destructive (tidak menghapus data akun/keluarga)
-- =============================================================================

-- =============================================================================
-- BAGIAN 0: PRE-FLIGHT CHECK DEPENDENSI
-- =============================================================================
DO $$
BEGIN
    IF to_regclass('public.sos_requests') IS NULL
       OR to_regclass('public.user_notification_preferences') IS NULL
       OR to_regclass('public.user_push_tokens') IS NULL
       OR to_regclass('public.family_members') IS NULL THEN
        RAISE EXCEPTION 'Dependensi belum terpenuhi: pastikan Migration 01, 06, 07, 08, 14, 16, dan 18 sudah dijalankan.';
    END IF;
END $$;

-- =============================================================================
-- BAGIAN 1: PEMISAHAN MODE SOS ('simulation' | 'family_test' | 'active')
-- =============================================================================

-- 1.1 Preferensi mode SOS pada user_notification_preferences
ALTER TABLE public.user_notification_preferences
    ADD COLUMN IF NOT EXISTS sos_mode VARCHAR(24) NOT NULL DEFAULT 'family_test';

ALTER TABLE public.user_notification_preferences
    DROP CONSTRAINT IF EXISTS chk_unp_sos_mode;
ALTER TABLE public.user_notification_preferences
    ADD CONSTRAINT chk_unp_sos_mode
    CHECK (sos_mode IN ('simulation', 'family_test', 'active'));

-- Sinkronkan baris lama secara aman:
-- - Jika sebelumnya sos_test_mode = FALSE -> 'active'
-- - Selain itu -> 'family_test' (uji notifikasi keluarga berlabel [SIMULASI], aman tanpa dialer/RS)
UPDATE public.user_notification_preferences
SET sos_mode = CASE
    WHEN sos_test_mode = FALSE THEN 'active'
    ELSE 'family_test'
END
WHERE sos_mode IS NULL OR sos_mode NOT IN ('simulation', 'family_test', 'active');

COMMENT ON COLUMN public.user_notification_preferences.sos_mode IS
'Mode Emergency SOS: simulation (catat lokal/DB saja), family_test (push nyata berlabel [SIMULASI] tanpa dialer/RS), atau active (SOS aktif keluarga, RS tetap simulasi).';

-- 1.2 Kolom mode & ringkasan pengiriman push pada public.sos_requests
ALTER TABLE public.sos_requests
    ADD COLUMN IF NOT EXISTS sos_mode VARCHAR(24) NOT NULL DEFAULT 'simulation',
    ADD COLUMN IF NOT EXISTS push_delivery_summary JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.sos_requests
    DROP CONSTRAINT IF EXISTS chk_sos_requests_sos_mode;
ALTER TABLE public.sos_requests
    ADD CONSTRAINT chk_sos_requests_sos_mode
    CHECK (sos_mode IN ('simulation', 'family_test', 'active'));

COMMENT ON COLUMN public.sos_requests.sos_mode IS
'Mode kejadian SOS saat diaktifkan: simulation, family_test, atau active.';

COMMENT ON COLUMN public.sos_requests.push_delivery_summary IS
'Ringkasan hasil pengiriman Expo Push API (target, terkirim, gagal, ticket, receipt, dan alasan kegagalan).';

-- =============================================================================
-- BAGIAN 2: TABEL LOG PENGIRIMAN PUSH & RECEIPT (public.sos_notification_logs)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.sos_notification_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sos_request_id UUID NOT NULL REFERENCES public.sos_requests(id) ON DELETE CASCADE,
    event_action VARCHAR(20) NOT NULL DEFAULT 'activate'
        CHECK (event_action IN ('activate', 'ended')),
    sos_mode VARCHAR(24) NOT NULL DEFAULT 'family_test'
        CHECK (sos_mode IN ('simulation', 'family_test', 'active')),
    sender_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    recipient_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    recipient_member_id UUID REFERENCES public.family_members(id) ON DELETE SET NULL,
    platform VARCHAR(20),
    masked_token VARCHAR(64),
    ticket_id VARCHAR(120),
    ticket_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (ticket_status IN ('ok', 'error', 'skipped', 'pending')),
    ticket_error_code VARCHAR(80),
    ticket_error_message TEXT,
    receipt_status VARCHAR(20)
        CHECK (receipt_status IS NULL OR receipt_status IN ('ok', 'error', 'pending')),
    receipt_error_code VARCHAR(80),
    receipt_error_message TEXT,
    receipt_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sos_notif_logs_request
    ON public.sos_notification_logs (sos_request_id, event_action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sos_notif_logs_ticket
    ON public.sos_notification_logs (ticket_id)
    WHERE ticket_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sos_notif_logs_recipient
    ON public.sos_notification_logs (recipient_user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_sos_notification_logs_updated_at ON public.sos_notification_logs;
CREATE TRIGGER trg_sos_notification_logs_updated_at
    BEFORE UPDATE ON public.sos_notification_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.sos_notification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sos_notification_logs_select_policy" ON public.sos_notification_logs;
CREATE POLICY "sos_notification_logs_select_policy"
ON public.sos_notification_logs
FOR SELECT
TO authenticated
USING (
    public.is_admin()
    OR sender_user_id = auth.uid()
    OR recipient_user_id = auth.uid()
);

-- =============================================================================
-- BAGIAN 3: HELPER GRUP KELUARGA & SINKRONISASI STATUS SOS ANTAR ANGGOTA
-- =============================================================================

-- Helper SECURITY DEFINER: memeriksa apakah auth.uid() berbagi minimal 1 family_id yang sama dengan target_user_id
CREATE OR REPLACE FUNCTION public.shares_family_group_with(target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        WITH caller_families AS (
            SELECT f.id AS family_id
            FROM public.families f
            WHERE f.created_by = auth.uid()
            UNION
            SELECT fm.family_id
            FROM public.family_members fm
            WHERE fm.user_id = auth.uid()
        ),
        target_families AS (
            SELECT f.id AS family_id
            FROM public.families f
            WHERE f.created_by = target_user_id
            UNION
            SELECT fm.family_id
            FROM public.family_members fm
            WHERE fm.user_id = target_user_id
        )
        SELECT 1
        FROM caller_families cf
        JOIN target_families tf ON tf.family_id = cf.family_id
    );
$$;

REVOKE ALL ON FUNCTION public.shares_family_group_with(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shares_family_group_with(UUID) TO authenticated;

-- Perluas SELECT policy pada sos_requests:
-- - Admin dapat melihat semua.
-- - Pemilik SOS dapat melihat miliknya sendiri.
-- - Anggota keluarga terverifikasi yang masuk notified_user_ids ATAU berada pada family_id yang sama
--   pada mode 'family_test' / 'active' dapat melihat detail kejadian & sinkronisasi status ketika SOS dihentikan.
DROP POLICY IF EXISTS "sos_requests_select_policy" ON public.sos_requests;
CREATE POLICY "sos_requests_select_policy"
ON public.sos_requests
FOR SELECT
TO authenticated
USING (
    public.is_admin()
    OR auth.uid() = user_id
    OR (auth.uid() = ANY(notified_user_ids))
    OR (
        sos_mode IN ('family_test', 'active')
        AND user_id IS NOT NULL
        AND public.shares_family_group_with(user_id)
    )
);

-- Perbarui acknowledge_family_sos agar anggota keluarga satu grup pada mode family_test/active juga dapat merespons
CREATE OR REPLACE FUNCTION public.acknowledge_family_sos(
    p_sos_id UUID,
    p_response_note TEXT DEFAULT 'Sedang mengecek kondisi keluarga'
)
RETURNS public.sos_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
      AND (
          auth.uid() = ANY(notified_user_ids)
          OR auth.uid() = user_id
          OR (
              sos_mode IN ('family_test', 'active')
              AND user_id IS NOT NULL
              AND public.shares_family_group_with(user_id)
          )
      )
    RETURNING * INTO v_updated;

    IF v_updated.id IS NULL THEN
        RAISE EXCEPTION 'Anda tidak memiliki akses untuk merespons kejadian SOS ini.';
    END IF;

    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_family_sos(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acknowledge_family_sos(UUID, TEXT) TO authenticated;

-- =============================================================================
-- BAGIAN 4: RPC LIFECYCLE MULTI-DEVICE PUSH TOKEN (DAFTAR, ROTASI, LOGOUT)
-- =============================================================================

-- 4.1 Mendaftarkan / memperbarui ExponentPushToken perangkat aktif untuk akun yang sedang login:
--     - Menonaktifkan token yang sama apabila sebelumnya tertaut pada akun lain di perangkat fisik ini.
--     - Menonaktifkan token lama pada device_id yang sama milik akun ini apabila terjadi rotasi token.
--     - Mendukung beberapa perangkat sekaligus dalam satu akun (device_id berbeda tetap aktif bersamaan).
CREATE OR REPLACE FUNCTION public.register_my_push_token(
    p_expo_push_token TEXT,
    p_device_id TEXT DEFAULT NULL,
    p_device_name TEXT DEFAULT NULL,
    p_platform TEXT DEFAULT 'android'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_token TEXT;
    v_device_id TEXT;
    v_device_name TEXT;
    v_platform TEXT;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    v_token := trim(coalesce(p_expo_push_token, ''));
    IF v_token = '' OR v_token NOT LIKE 'ExponentPushToken[%' THEN
        RAISE EXCEPTION 'Format Expo Push Token tidak valid.';
    END IF;

    v_device_id := NULLIF(LEFT(trim(coalesce(p_device_id, '')), 120), '');
    v_device_name := NULLIF(LEFT(trim(coalesce(p_device_name, '')), 120), '');
    v_platform := CASE lower(trim(coalesce(p_platform, 'android')))
        WHEN 'android' THEN 'android'
        WHEN 'ios' THEN 'ios'
        WHEN 'web' THEN 'web'
        ELSE 'other'
    END;

    -- 1. Lepas/nonaktifkan token fisik ini dari akun lain bila HP sebelumnya dipakai akun berbeda
    UPDATE public.user_push_tokens
    SET is_active = FALSE,
        last_error = 'reassigned_to_another_account',
        updated_at = NOW()
    WHERE expo_push_token = v_token
      AND user_id <> v_uid
      AND is_active = TRUE;

    UPDATE public.user_notification_preferences
    SET expo_push_token = NULL,
        updated_at = NOW()
    WHERE expo_push_token = v_token
      AND user_id <> v_uid;

    -- 2. Jika perangkat fisik (device_id) milik akun ini mengalami rotasi token, nonaktifkan token lama
    IF v_device_id IS NOT NULL THEN
        UPDATE public.user_push_tokens
        SET is_active = FALSE,
            last_error = 'rotated_token',
            updated_at = NOW()
        WHERE user_id = v_uid
          AND device_id = v_device_id
          AND expo_push_token <> v_token
          AND is_active = TRUE;
    END IF;

    -- 3. Simpan atau aktifkan token terbaru untuk perangkat ini (multi-perangkat tetap didukung)
    INSERT INTO public.user_push_tokens (
        user_id,
        expo_push_token,
        device_id,
        device_name,
        platform,
        is_active,
        last_registered_at,
        last_error,
        updated_at
    ) VALUES (
        v_uid,
        v_token,
        v_device_id,
        v_device_name,
        v_platform,
        TRUE,
        NOW(),
        NULL,
        NOW()
    )
    ON CONFLICT (user_id, expo_push_token) DO UPDATE SET
        device_id = COALESCE(EXCLUDED.device_id, public.user_push_tokens.device_id),
        device_name = COALESCE(EXCLUDED.device_name, public.user_push_tokens.device_name),
        platform = EXCLUDED.platform,
        is_active = TRUE,
        last_registered_at = NOW(),
        last_error = NULL,
        updated_at = NOW();

    -- 4. Sinkronkan ke user_notification_preferences tanpa menimpa preferensi consent yang sudah diatur pengguna
    INSERT INTO public.user_notification_preferences (
        user_id,
        expo_push_token,
        updated_at
    ) VALUES (
        v_uid,
        v_token,
        NOW()
    )
    ON CONFLICT (user_id) DO UPDATE SET
        expo_push_token = EXCLUDED.expo_push_token,
        updated_at = NOW();

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.register_my_push_token(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_my_push_token(TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 4.2 Menonaktifkan token perangkat saat ini ketika pengguna logout (tidak memengaruhi perangkat lain milik akun yang sama)
CREATE OR REPLACE FUNCTION public.deactivate_my_push_token(
    p_expo_push_token TEXT DEFAULT NULL,
    p_device_id TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_token TEXT;
    v_device_id TEXT;
    v_fallback_token TEXT;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN FALSE;
    END IF;

    v_token := NULLIF(trim(coalesce(p_expo_push_token, '')), '');
    v_device_id := NULLIF(LEFT(trim(coalesce(p_device_id, '')), 120), '');

    IF v_token IS NOT NULL THEN
        UPDATE public.user_push_tokens
        SET is_active = FALSE,
            last_error = 'user_logged_out',
            updated_at = NOW()
        WHERE user_id = v_uid
          AND expo_push_token = v_token
          AND is_active = TRUE;
    ELSIF v_device_id IS NOT NULL THEN
        UPDATE public.user_push_tokens
        SET is_active = FALSE,
            last_error = 'user_logged_out',
            updated_at = NOW()
        WHERE user_id = v_uid
          AND device_id = v_device_id
          AND is_active = TRUE;
    END IF;

    -- Perbarui legacy expo_push_token ke perangkat lain yang masih aktif (atau NULL bila sudah tidak ada)
    SELECT upt.expo_push_token INTO v_fallback_token
    FROM public.user_push_tokens upt
    WHERE upt.user_id = v_uid
      AND upt.is_active = TRUE
      AND upt.expo_push_token LIKE 'ExponentPushToken[%'
    ORDER BY upt.last_registered_at DESC
    LIMIT 1;

    UPDATE public.user_notification_preferences
    SET expo_push_token = v_fallback_token,
        updated_at = NOW()
    WHERE user_id = v_uid
      AND (
          v_token IS NULL
          OR expo_push_token = v_token
          OR v_fallback_token IS NULL
      );

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.deactivate_my_push_token(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.deactivate_my_push_token(TEXT, TEXT) TO authenticated;

-- 4.3 Perbarui get_family_sos_recipient_status agar juga menghitung jumlah perangkat aktif
--     (tanpa membocorkan nilai token mentah ke klien)
DROP FUNCTION IF EXISTS public.get_family_sos_recipient_status(UUID[]);

CREATE OR REPLACE FUNCTION public.get_family_sos_recipient_status(
    p_member_ids UUID[]
)
RETURNS TABLE (
    member_id UUID,
    linked_user_id UUID,
    has_verified_account BOOLEAN,
    has_consent BOOLEAN,
    has_push_token BOOLEAN,
    active_device_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
            EXISTS (
                SELECT 1
                FROM public.user_push_tokens upt
                WHERE upt.user_id = fm.user_id
                  AND upt.is_active = TRUE
                  AND upt.expo_push_token LIKE 'ExponentPushToken[%'
            )
            OR (
                unp.expo_push_token IS NOT NULL
                AND unp.expo_push_token LIKE 'ExponentPushToken[%'
            )
        ) AS has_push_token,
        GREATEST(
            (
                SELECT COUNT(*)::INTEGER
                FROM public.user_push_tokens upt
                WHERE upt.user_id = fm.user_id
                  AND upt.is_active = TRUE
                  AND upt.expo_push_token LIKE 'ExponentPushToken[%'
            ),
            CASE
                WHEN unp.expo_push_token IS NOT NULL
                     AND unp.expo_push_token LIKE 'ExponentPushToken[%'
                THEN 1
                ELSE 0
            END
        )::INTEGER AS active_device_count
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
