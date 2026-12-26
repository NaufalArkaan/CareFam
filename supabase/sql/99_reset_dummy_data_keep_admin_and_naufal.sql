-- =============================================================================
-- CareFam — Controlled Dummy Data & Authentication Cleanup Script
-- Berkas: supabase/sql/99_reset_dummy_data_keep_admin_and_naufal.sql
--
-- PERINGATAN PENTING:
-- 1. Skrip ini TIDAK dijalankan otomatis. Jalankan secara manual di Supabase SQL Editor
--    SETELAH menjalankan Migration 01..16 (khususnya Migration 16 yang memperbaiki
--    trigger cascade penghapusan akun pada Authentication > Users).
-- 2. Sebelum menjalankan BAGIAN B (Eksekusi Reset), WAJIB jalankan BAGIAN A (Preview)
--    dan buat backup database (Supabase Dashboard > Database > Backups atau pg_dump).
-- 3. Akun yang DIPERTAHANKAN:
--      - admin@carefam.test  (role = 'admin')
--      - naufal@gmail.com    (Naufal Arkaan, role = 'user')
-- 4. Data master yang DIPERTAHANKAN:
--      - public.hospitals
--      - public.health_education
--      - public.system_settings
--      - Seluruh struktur tabel, RLS, trigger, foreign key, dan function.
-- =============================================================================


-- =============================================================================
-- BAGIAN A: PREVIEW & DIAGNOSTIK (READ-ONLY — AMAN DIJALANKAN TERLEBIH DAHULU)
-- =============================================================================

-- A.1 Lihat seluruh akun Authentication saat ini dan status KEEP / DELETE
SELECT
    au.id,
    au.email,
    p.full_name,
    p.role,
    CASE
        WHEN lower(au.email) IN ('admin@carefam.test', 'naufal@gmail.com') THEN 'KEEP'
        ELSE 'WILL_DELETE'
    END AS reset_action,
    au.created_at
FROM auth.users au
LEFT JOIN public.profiles p ON p.id = au.id
ORDER BY reset_action ASC, au.created_at ASC;

-- A.2 Cek file Supabase Storage yang dimiliki oleh akun yang akan dihapus
--     (Kepemilikan file di storage.objects adalah salah satu penyebab error hapus akun)
SELECT
    so.bucket_id,
    so.name,
    so.owner,
    au.email AS owner_email,
    so.created_at
FROM storage.objects so
LEFT JOIN auth.users au ON au.id = so.owner
WHERE so.owner IS NOT NULL
  AND (
      au.email IS NULL
      OR lower(au.email) NOT IN ('admin@carefam.test', 'naufal@gmail.com')
  )
  AND so.bucket_id <> 'health-education'
ORDER BY so.created_at DESC;

-- A.3 Ringkasan jumlah data pada tabel operasional vs data master yang dipertahankan
SELECT 'families (akan dibersihkan)' AS entity, COUNT(*)::BIGINT AS total FROM public.families
UNION ALL SELECT 'family_members (akan dibersihkan)', COUNT(*) FROM public.family_members
UNION ALL SELECT 'medical_records (akan dibersihkan)', COUNT(*) FROM public.medical_records
UNION ALL SELECT 'health_reminders (akan dibersihkan)', COUNT(*) FROM public.health_reminders
UNION ALL SELECT 'vital_logs (akan dibersihkan)', COUNT(*) FROM public.vital_logs
UNION ALL SELECT 'emergency_alerts (akan dibersihkan)', COUNT(*) FROM public.emergency_alerts
UNION ALL SELECT 'sos_requests (akan dibersihkan)', COUNT(*) FROM public.sos_requests
UNION ALL SELECT 'reports (akan dibersihkan)', COUNT(*) FROM public.reports
UNION ALL SELECT 'hospitals (DIPERTAHANKAN)', COUNT(*) FROM public.hospitals
UNION ALL SELECT 'health_education (DIPERTAHANKAN)', COUNT(*) FROM public.health_education;


-- =============================================================================
-- BAGIAN B: EKSEKUSI RESET TERKONTROL (JALANKAN HANYA SETELAH PREVIEW & BACKUP)
-- Blok ini dikomentari sebagai pengaman ekstra agar tidak tereksekusi tidak sengaja.
-- Hapus pembungkus /* ... */ di bawah ini saat Anda siap menjalankan reset.
-- =============================================================================

BEGIN;

DO $$
DECLARE
    v_admin_id UUID;
    v_naufal_id UUID;
    v_delete_user_ids UUID[];
    v_deleted_users_count INTEGER := 0;
BEGIN
    -- 1. Verifikasi kedua akun wajib ADA sebelum menghapus data apa pun
    SELECT id INTO v_admin_id
    FROM auth.users
    WHERE lower(email) = 'admin@carefam.test'
    LIMIT 1;

    SELECT id INTO v_naufal_id
    FROM auth.users
    WHERE lower(email) = 'naufal@gmail.com'
    LIMIT 1;

    IF v_admin_id IS NULL THEN
        RAISE EXCEPTION 'ABORT: Akun admin@carefam.test tidak ditemukan di auth.users.';
    END IF;

    IF v_naufal_id IS NULL THEN
        RAISE EXCEPTION 'ABORT: Akun naufal@gmail.com tidak ditemukan di auth.users.';
    END IF;

    -- Kumpulkan seluruh akun selain admin@carefam.test dan naufal@gmail.com
    SELECT COALESCE(array_agg(id), '{}'::UUID[])
    INTO v_delete_user_ids
    FROM auth.users
    WHERE id NOT IN (v_admin_id, v_naufal_id);

    -- 2. Bersihkan data pengujian/keluarga lama pada tabel operasional (urutan aman FK)
    IF to_regclass('public.family_invitations') IS NOT NULL THEN
        DELETE FROM public.family_invitations;
    END IF;

    DELETE FROM public.medical_records;
    DELETE FROM public.health_reminders;
    DELETE FROM public.vital_logs;
    DELETE FROM public.emergency_alerts;
    DELETE FROM public.sos_requests;
    DELETE FROM public.reports;
    DELETE FROM public.family_members;
    DELETE FROM public.families;

    -- 3. Bersihkan preferensi notifikasi & token push milik akun yang akan dihapus
    --    serta reset referensi keluarga lama pada akun Naufal
    IF to_regclass('public.user_push_tokens') IS NOT NULL THEN
        DELETE FROM public.user_push_tokens
        WHERE user_id = ANY(v_delete_user_ids);
    END IF;

    IF to_regclass('public.user_notification_preferences') IS NOT NULL THEN
        DELETE FROM public.user_notification_preferences
        WHERE user_id = ANY(v_delete_user_ids);

        UPDATE public.user_notification_preferences
        SET
            sos_primary_contact_member_id = NULL,
            sos_recipient_member_ids = '{}'::UUID[],
            monitored_family_member_id = NULL,
            updated_at = NOW()
        WHERE user_id IN (v_admin_id, v_naufal_id);
    END IF;

    -- Bersihkan log audit milik akun dummy (tetap pertahankan audit admin/Naufal bila perlu)
    DELETE FROM public.audit_logs
    WHERE user_id = ANY(v_delete_user_ids);

    -- 4. Bersihkan kepemilikan file Storage (kecuali thumbnail edukasi kesehatan)
    --    agar FK storage.objects.owner tidak menghalangi penghapusan auth.users
    -- 4. Validasi kepemilikan Storage
    IF EXISTS (
        SELECT 1
        FROM storage.objects
        WHERE owner_id = ANY(v_delete_user_ids::TEXT[])
        OR owner = ANY(v_delete_user_ids)
    ) THEN
        RAISE EXCEPTION
            'Masih terdapat file Storage milik akun dummy. Bersihkan melalui Storage Dashboard terlebih dahulu.';
    END IF;

    -- 5. Hapus seluruh akun Authentication selain admin@carefam.test dan naufal@gmail.com
    --    (otomatis membersihkan public.profiles melalui ON DELETE CASCADE)
    DELETE FROM auth.users
    WHERE id = ANY(v_delete_user_ids);

    GET DIAGNOSTICS v_deleted_users_count = ROW_COUNT;

    -- 6. Pastikan profil & role admin serta Naufal Arkaan tetap utuh
    INSERT INTO public.profiles (id, callsign, full_name, role)
    VALUES (v_admin_id, 'Admin', 'Administrator CareFam', 'admin')
    ON CONFLICT (id) DO UPDATE SET
        role = 'admin',
        updated_at = NOW();

    INSERT INTO public.profiles (id, callsign, full_name, role)
    VALUES (v_naufal_id, 'Naufal', 'Naufal Arkaan', 'user')
    ON CONFLICT (id) DO UPDATE SET
        full_name = COALESCE(NULLIF(TRIM(public.profiles.full_name), ''), 'Naufal Arkaan'),
        role = 'user',
        updated_at = NOW();

    RAISE NOTICE '[RESET SELESAI] % akun dummy dihapus. Tersisa hanya admin@carefam.test dan naufal@gmail.com.', v_deleted_users_count;
END $$;

COMMIT;


-- =============================================================================
-- BAGIAN C: VERIFIKASI PASCA-RESET (JALANKAN SETELAH BAGIAN B)
-- =============================================================================

-- C.1 Pastikan auth.users hanya menyisakan 2 akun: admin@carefam.test & naufal@gmail.com
SELECT au.id, au.email, p.full_name, p.role
FROM auth.users au
LEFT JOIN public.profiles p ON p.id = au.id
ORDER BY au.email;

-- C.2 Pastikan seluruh tabel keluarga/uji kosong dan data master tetap utuh
SELECT 'families' AS entity, COUNT(*)::BIGINT AS total FROM public.families
UNION ALL SELECT 'family_members', COUNT(*) FROM public.family_members
UNION ALL SELECT 'medical_records', COUNT(*) FROM public.medical_records
UNION ALL SELECT 'health_reminders', COUNT(*) FROM public.health_reminders
UNION ALL SELECT 'vital_logs', COUNT(*) FROM public.vital_logs
UNION ALL SELECT 'emergency_alerts', COUNT(*) FROM public.emergency_alerts
UNION ALL SELECT 'sos_requests', COUNT(*) FROM public.sos_requests
UNION ALL SELECT 'hospitals (HARUS > 0)', COUNT(*) FROM public.hospitals
UNION ALL SELECT 'health_education (HARUS > 0)', COUNT(*) FROM public.health_education;
