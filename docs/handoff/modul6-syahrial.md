# Handoff Modul 6 — Syahrial (Penerima Pemberitahuan & Perutean Dalam Aplikasi CareFam)

## 1. Identitas & Ringkasan Peran
- **Anggota:** Syahrial
- **Modul:** Modul 6 — Push Notification (Bagian: **Penerima Pemberitahuan & Perutean Dalam Aplikasi — 10%**)
- **Acuan:** `docs/SPEC-MODUL-6.md`, Modul 6 bagian 4.1–4.2, Codelab 3, serta koordinasi handoff Naufal (`docs/handoff/modul6-naufal.md`) dan Robi (`docs/handoff/modul6-robi.md`).
- **Tanggung Jawab:**
  1. Menyepakati kontrak payload notifikasi yang stabil dan bebas data pribadi sensitif bersama Naufal dan Robi.
  2. Menangani penerima notifikasi pada tiga kondisi siklus hidup: **Foreground**, **Background/Tap**, dan **Cold-Start** tanpa menduplikasi foreground display handler milik Naufal.
  3. Memvalidasi payload `content.data` (`type`, `screen`, serta parameter ID seperti `reportId`, `recordId`, `memberId`, `articleId`) melalui allowlist internal ke route CareFam yang benar-benar tersedia.
  4. Menyediakan fungsi perutean terpusat `routeToNotificationDestination()` dengan pengecekan kesiapan router, proteksi Auth Guard, pencegahan navigasi ganda, dan fallback aman.
  5. Memastikan seluruh listener didaftarkan sekali saat mount dan dibersihkan menggunakan `.remove()` pada cleanup `useEffect`.

---

## 2. File yang Dibuat & Diubah

| File | Status | Keterangan |
|---|:---:|---|
| `services/notificationRoutingService.ts` | **Baru** | Kontrak payload, validasi tipe & format parameter ID (`isValidRouteParamId`), allowlist internal route CareFam (`resolveNotificationPayload`), dan fungsi perutean terpusat (`routeToNotificationDestination`). |
| `services/pushNotificationService.ts` | **Diubah** | Menyelaraskan `resolveNotificationTargetRoute` dan `AllowedNotificationRoute` agar mendelegasikan ke `services/notificationRoutingService.ts` tanpa duplikasi allowlist, sambil mempertahankan `recordIncomingNotification()` milik Robi. |
| `app/_layout.tsx` | **Diubah** | Menyempurnakan listener notifikasi (mount-only `[]`, deduplikasi modul `handledNotificationKeys`, cleanup `.remove()`), pengecekan `useRootNavigationState()?.key`, antrean `pendingNotification` agar tidak berbenturan dengan Auth Guard, serta pemanggilan `routeToNotificationDestination()`. |
| `docs/handoff/modul6-syahrial.md` | **Baru** | Dokumen handoff resmi ini. |

> **Isolasi Modul 1–5 & Pekerjaan Anggota Lain:** Tidak mengubah `services/localNotificationService.ts`, `app/health-reminder.tsx`, `app/push-notifications.tsx`, maupun fitur Auth, Family, Medical Records, Hospital Finder, Emergency SOS, Weather, dan Location. Foreground display handler Naufal (`configureForegroundNotificationHandler()`) tetap dipanggil satu kali pada level modul `app/_layout.tsx`.

---

## 3. Peta Route Aktual CareFam & Allowlist Internal

Berdasarkan audit direktori `app/`, CareFam tidak memakai route `/report-detail` milik user; laporan ditangani di panel admin `/admin/reports`. Seluruh nilai `screen` dari payload dicocokkan melalui allowlist internal (tidak pernah diteruskan langsung sebagai `router.push(data.screen as any)`):

| Nilai `screen` pada Payload | Parameter Wajib | Kondisi Role | Route Aktual CareFam |
|---|---|---|---|
| `dashboard` | — | User / Admin | `/dashboard` |
| `medical-records` | — | User / Admin | `/medical-records` |
| `family` | — | User / Admin | `/family` |
| `health-reminder` | — | User / Admin | `/health-reminder` |
| `push-notifications` | — | User / Admin | `/push-notifications` |
| `hospital-finder` | — | User / Admin | `/hospital-finder` |
| `emergency-sos` | — | User / Admin | `/emergency-sos` |
| `education` | — | User / Admin | `/education` |
| `medical-record-detail` | `recordId` (atau `id`) | User / Admin | `/medical-records/[id]` |
| `family-detail` | `memberId` (atau `id`) | User / Admin | `/family/[id]` |
| `education-detail` | `articleId` (atau `id`) | User / Admin | `/education/[id]` |
| `admin-dashboard` | — | Admin | `/admin/dashboard` |
| `admin-reports` | — | Admin | `/admin/reports` |
| `admin-sos` | — | Admin | `/admin/sos` |
| `report-detail` | `reportId` | Admin | `/admin/reports` *(user biasa dialihkan ke fallback aman `/dashboard`)* |

---

## 4. Kontrak Payload Stabil (Sinkron Naufal, Robi, & Syahrial)

Seluruh payload hanya berisi metadata perutean non-sensitif (dilarang menyertakan token, email, nomor telepon, diagnosis, atau koordinat rinci):

### A. Notifikasi Pengingat Lokal & Uji Push (Naufal & Robi)
```json
{
  "type": "health_reminder",
  "screen": "medical-records",
  "reminderKind": "scheduled",
  "category": "medical_review"
}
```
```json
{
  "type": "health_reminder",
  "screen": "push-notifications",
  "reminderKind": "remote_test"
}
```

### B. Notifikasi Detail Berparameter & Update Laporan
```json
{
  "type": "medical_record_update",
  "screen": "medical-record-detail",
  "recordId": "REC_123"
}
```
```json
{
  "type": "report_update",
  "screen": "report-detail",
  "reportId": "REPORT_ID"
}
```

---

## 5. Validasi Payload & Aturan Fallback Aman

Diimplementasikan pada `resolveNotificationPayload()` di `services/notificationRoutingService.ts`:

1. **Bentuk Objek:** Payload harus berupa plain object (`isRecord(data)`), bukan `null`, primitif, atau array (`status: 'invalid_payload'`).
2. **Validasi `type` (opsional):** Jika disertakan, wajib berupa string yang termasuk dalam `'health_reminder' | 'medical_record_update' | 'family_update' | 'education_update' | 'report_update' | 'system_notice'` (`status: 'invalid_type'`).
3. **Validasi `screen` (wajib):** Harus string non-kosong; dinormalisasi (`trim`, hapus leading `/`, `lowercase`) lalu dicocokkan dengan allowlist (`status: 'missing_screen'` atau `'unknown_screen'`).
4. **Validasi Parameter ID (`isValidRouteParamId`):** Parameter `reportId`, `recordId`, `memberId`, atau `articleId` wajib berupa string non-kosong berpanjang `1..64` dengan pola `^[a-zA-Z0-9_-]+$` (menolak angka, `null`, spasi kosong, `/`, `..`, `?`, dan `#`).
5. **Validasi Peran:** Route admin hanya diizinkan bila `isAdmin === true` (`status: 'unauthorized_role'`).
6. **Fallback Aman (`getSafeFallbackRoute`):** Setiap payload tidak valid / tidak dikenal menghasilkan `targetRoute: null` dan `resolvedRoute` menuju `/dashboard` (untuk user biasa) atau `/admin/dashboard` (untuk admin), tanpa crash.

---

## 6. Listener Foreground, Background, Cold-Start, & Cleanup

Diimplementasikan di `app/_layout.tsx` di dalam komponen `RootNavigation`:

1. **Foreground (`Notifications.addNotificationReceivedListener`):**
   - Dipicu saat notifikasi tiba ketika aplikasi aktif.
   - Memperbarui ringkasan notifikasi terbaru melalui `recordIncomingNotification(notification, "foreground")` untuk kartu status di `/push-notifications`.
   - Tampilan banner/suara tetap diatur satu kali oleh `configureForegroundNotificationHandler()` milik Naufal.
2. **Background / Tap (`Notifications.addNotificationResponseReceivedListener`):**
   - Menangkap interaksi ketukan pengguna pada notifikasi.
   - Mengekstrak `response.notification.request.content.data` via `extractNotificationResponseData(response)`, melakukan deduplikasi, lalu mengantrekan navigasi ke `pendingNotification`.
3. **Cold-Start (`Notifications.getLastNotificationResponseAsync`):**
   - Memeriksa respons yang meluncurkan aplikasi dari kondisi tertutup dengan guard `isMounted` agar aman terhadap unmount cepat.
4. **Eksekusi Routing Aman (`routeToNotificationDestination`):**
   - Menunggu tiga syarat sebelum menavigasi: `isRouterReady` (`Boolean(useRootNavigationState()?.key)`), `!isLoading` (Auth rehydration selesai), dan Auth Guard telah keluar dari rute awal `/` atau `/login` (mencegah `router.replace(homeRoute)` menimpa tujuan notifikasi pada cold-start).
   - Jika pengguna belum login (`!isAuthenticated`), antrean dibersihkan dan Auth Guard mengarahkan ke `/login` sehingga area privat tetap terkunci.
   - Jika `currentPathname === destination`, navigasi dilewati (`already_on_destination`) agar tidak menumpuk layar ganda.
   - Payload valid memanggil `router.push(destination)`; fallback invalid memanggil `router.replace(destination)`.
5. **Anti-Duplikasi & Cleanup `.remove()`:**
   - `useEffect` registrasi listener memakai dependency array kosong `[]` sehingga tidak dipasang ulang saat render atau token refresh.
   - Deduplikasi tingkat modul `handledNotificationKeys` (`${identifier}:${actionIdentifier}`) mencegah navigasi ganda antara `getLastNotificationResponseAsync` dan listener respons maupun saat hot reload.
   - Cleanup mengembalikan `isMounted = false`, `receivedSub.remove()`, dan `responseSub.remove()`.

---

## 7. Skenario Uji & Hasil Aktual

### A. Verifikasi Statis & Unit Logika (Dijalankan Langsung)

| Skenario Uji | Metode Verifikasi | Hasil Aktual |
|---|---|---|
| TypeScript Check (`npx tsc --noEmit`) | Command line (`npx tsc --noEmit`) | **Lulus** — Exit code `0`, 0 error di seluruh repository. |
| Audit Tipe Terlarang (`any`, `@ts-ignore`, `as any`) | `Select-String` pada `services/notificationRoutingService.ts` & `app/_layout.tsx` | **Lulus** — 0 temuan. |
| Payload valid statis (`health_reminder` → `medical-records`, `/push-notifications`) | Eksekusi Node assertion script pada hasil kompilasi `notificationRoutingService.ts` | **Lulus** — Memetakan ke `/medical-records` & `/push-notifications` (`isValid: true`). |
| Payload valid dinamis (`medical-record-detail`, `family-detail`, `education-detail`) | Eksekusi Node assertion script | **Lulus** — Memetakan ke `/medical-records/rec_42`, `/family/mem-2`, `/education/art-99`. |
| Payload `report_update` (`report-detail` + `reportId`) untuk Admin vs User | Eksekusi Node assertion script | **Lulus** — Admin diarahkan ke `/admin/reports`; User non-admin dialihkan aman ke `/dashboard`. |
| Payload tanpa `screen` / `screen` tidak dikenal / path traversal (`../secret`, `https://evil.com`) | Eksekusi Node assertion script | **Lulus** — `isValid: false`, `targetRoute: null`, fallback aman ke `/dashboard`. |
| Parameter ID kosong, spasi, angka, `null`, atau karakter ilegal (`../hack`, `a/b`) | Eksekusi Node assertion script | **Lulus** — `status: 'invalid_parameter'`, fallback aman tanpa crash. |
| `type` tidak valid / payload bukan objek (`null`, array) | Eksekusi Node assertion script | **Lulus** — Ditandai `invalid_type` / `invalid_payload` dan dialihkan ke fallback aman. |
| Guard router belum siap (`isRouterReady: false`), guest (`isAuthenticated: false`), dan rute sama (`already_on_destination`) | Mock `router.push` & `router.replace` pada `routeToNotificationDestination()` | **Lulus** — Tidak memanggil navigasi saat router belum siap, guest, atau sudah berada di layar tujuan. |

### B. Verifikasi Runtime Perangkat Nyata (Belum Dijalankan di Sesi Ini — Siap Uji Perangkat)

> Catatan jujur: Lingkungan sesi ini berjalan di workspace desktop tanpa emulator Android/iOS atau perangkat fisik terpasang, sehingga pengujian interaksi OS native di bawah ini **belum dijalankan langsung pada perangkat** dan perlu diuji langsung pada Expo Go / Development Build sebelum demo.

| Skenario Uji Runtime | Prosedur Pengujian pada Perangkat | Status Aktual |
|---|---|---|
| Notifikasi tiba saat **Foreground** | Buka CareFam dalam kondisi login → picu notifikasi uji di `/push-notifications` atau `/health-reminder` → pastikan banner muncul via handler Naufal & kartu Notifikasi Terakhir di `/push-notifications` menampilkan sumber `Foreground`. | **Belum Diuji di Perangkat** (siap uji runtime). |
| Notifikasi saat **Background** lalu diketuk | Jadwalkan pengingat 10 detik di `/health-reminder` → tekan tombol Home (app ke background) → ketuk banner saat muncul → verifikasi aplikasi langsung membuka layar tujuan (`medical-records` / `family`). | **Belum Diuji di Perangkat** (siap uji runtime). |
| **Cold-Start** (app dihentikan lalu dibuka via tap notifikasi) | Jadwalkan notifikasi tertunda / kirim remote push → tutup paksa aplikasi → ketuk notifikasi dari tray sistem → verifikasi setelah auth pulih, aplikasi masuk ke `/dashboard` lalu langsung menuju screen tujuan tanpa navigasi ganda. | **Belum Diuji di Perangkat** (siap uji runtime). |
| Cleanup listener saat unmount / hot reload | Lakukan Fast Refresh pada mode dev (`r` / edit minor) lalu picu notifikasi → pastikan ringkasan & navigasi hanya terpicu satu kali. | **Belum Diuji di Perangkat** (terjamin secara kode oleh `[]` deps + `.remove()` + `handledNotificationKeys`). |
| Regresi Modul 1–5 | Uji alur login/logout, Family Management, Medical Records, Hospital Finder, dan Emergency SOS setelah perubahan `app/_layout.tsx`. | **Lulus Static Check / Belum Diuji Interaktif di Perangkat**. |
