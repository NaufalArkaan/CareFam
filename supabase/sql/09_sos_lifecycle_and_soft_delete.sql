-- =============================================================================
-- CareFam — Migration 09: SOS Active Lifecycle Guard & User Soft-Delete History
-- Berkas: supabase/sql/09_sos_lifecycle_and_soft_delete.sql
-- Sifat: Idempotent & Non-Destructive (catatan Admin Monitoring tetap utuh)
-- =============================================================================

-- 1. Kolom soft-delete / sembunyikan riwayat khusus sisi pengguna.
--    Admin SOS Monitoring tetap membaca seluruh baris public.sos_requests tanpa filter ini.
ALTER TABLE public.sos_requests
    ADD COLUMN IF NOT EXISTS hidden_by_user_at TIMESTAMPTZ;

COMMENT ON COLUMN public.sos_requests.hidden_by_user_at IS
'Timestamp soft-delete riwayat SOS oleh pemilik akun. Tidak menghapus baris dari database agar Admin SOS Monitoring tetap memiliki catatan audit lengkap.';

CREATE INDEX IF NOT EXISTS idx_sos_user_visible_history
    ON public.sos_requests (user_id, created_at DESC)
    WHERE hidden_by_user_at IS NULL;

-- 2. Trigger pencegahan duplikasi kejadian SOS aktif untuk pengguna yang sama (BEFORE INSERT)
--    Menggunakan trigger (bukan unique index langsung) agar aman terhadap data lama yang sudah ada.
CREATE OR REPLACE FUNCTION public.prevent_duplicate_active_sos_per_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.user_id IS NOT NULL AND NEW.status IN ('active', 'responding') THEN
        IF EXISTS (
            SELECT 1
            FROM public.sos_requests sr
            WHERE sr.user_id = NEW.user_id
              AND sr.status IN ('active', 'responding')
        ) THEN
            RAISE EXCEPTION 'Masih terdapat kejadian SOS aktif milik akun ini. Akhiri kejadian aktif terlebih dahulu sebelum membuat SOS baru.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_duplicate_active_sos ON public.sos_requests;
CREATE TRIGGER trg_prevent_duplicate_active_sos
    BEFORE INSERT ON public.sos_requests
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_duplicate_active_sos_per_user();

-- 3. Perbarui RPC update_own_sos_status agar selalu mencatat resolved_at saat SOS diakhiri
--    (baik berstatus 'resolved' maupun 'cancelled') dan hanya untuk milik akun aktif.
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
        resolved_at = NOW(),
        updated_at = NOW()
    WHERE id = p_sos_id
      AND user_id = auth.uid()
      AND status IN ('active', 'responding')
    RETURNING * INTO v_updated;

    IF v_updated.id IS NULL THEN
        RAISE EXCEPTION 'Kejadian SOS aktif tidak ditemukan atau bukan milik akun Anda.';
    END IF;

    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.update_own_sos_status(UUID, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_own_sos_status(UUID, VARCHAR) TO authenticated;

-- 4. RPC soft-delete riwayat SOS milik pengguna (individual, multi-pilih, atau bersihkan selesai).
--    Hanya mengizinkan status 'resolved' / 'cancelled' dan milik auth.uid();
--    TIDAK PERNAH menghapus baris fisik agar Admin SOS Monitoring tetap terjaga.
CREATE OR REPLACE FUNCTION public.hide_own_sos_history(
    p_sos_ids UUID[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER := 0;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    IF p_sos_ids IS NULL OR array_length(p_sos_ids, 1) IS NULL THEN
        RETURN 0;
    END IF;

    UPDATE public.sos_requests
    SET
        hidden_by_user_at = NOW(),
        updated_at = NOW()
    WHERE id = ANY(p_sos_ids)
      AND user_id = auth.uid()
      AND status IN ('resolved', 'cancelled')
      AND hidden_by_user_at IS NULL;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.hide_own_sos_history(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hide_own_sos_history(UUID[]) TO authenticated;

-- 5. RPC bersihkan seluruh riwayat SOS selesai/dibatalkan milik pengguna aktif
CREATE OR REPLACE FUNCTION public.clear_own_completed_sos_history()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER := 0;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    UPDATE public.sos_requests
    SET
        hidden_by_user_at = NOW(),
        updated_at = NOW()
    WHERE user_id = auth.uid()
      AND status IN ('resolved', 'cancelled')
      AND hidden_by_user_at IS NULL;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_own_completed_sos_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clear_own_completed_sos_history() TO authenticated;
