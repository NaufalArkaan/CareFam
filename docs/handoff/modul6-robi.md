# Handoff Modul 6 — Robi (Pendaftaran Token Push & Pengujian Push Jarak Jauh CareFam)

## 1. Identitas & Ringkasan Peran
- **Anggota:** Robi
- **Modul:** Modul 6 — Push Notification
- **Tanggung Jawab (Sesuai `docs/SPEC-MODUL-6.md` & Modul 6 bagian 3.1–3.5):**
  1. **Pendaftaran Token Push (5%):** Validasi perangkat fisik (`Device.isDevice`), konfigurasi Android Notification Channel (`setNotificationChannelAsync`), alur izin (`getPermissionsAsync` → `requestPermissionsAsync`), pembacaan & validasi `projectId` aktual dari `expo-constants`, pengambilan `ExponentPushToken` melalui `getExpoPushTokenAsync`, serta layar UI Push Notification bertema CareFam.
  2. **Pengujian Pemberitahuan Push Jarak Jauh (10%):** Verifikasi prasyarat FCM HTTP v1 / APNs / EAS, prosedur uji pengiriman melalui Expo Push Tool (`https://expo.dev/notifications`) pada perangkat fisik, dan pencatatan hasil pengujian aktual serta kendala secara jujur tanpa membocorkan token atau kredensial.

---

## 2. Dependency & Versi Aktual

| Package | Status | Versi di `package.json` | Fungsi |
|---|:---:|---|---|
| `expo` | Tetap | `^58.0.22` | Expo SDK project (tidak di-upgrade/downgrade). |
| `expo-notifications` | Sudah tersedia (Naufal) | `~58.1.11` | Android channel, permission, dan `getExpoPushTokenAsync`. |
| `expo-device` | Sudah tersedia | `~58.0.5` | Validasi perangkat fisik (`Device.isDevice`, `brand`, `modelName`, `osVersion`). |
| `expo-constants` | Sudah tersedia | `~58.0.14` | Membaca EAS `projectId` dari `Constants.expoConfig` / `Constants.easConfig`. |
| `expo-clipboard` | Baru (`npx expo install`) | `~58.0.4` | Tombol **Salin Token** secara aman ke clipboard perangkat. |

---

## 3. File yang Dibuat & Diubah

| File | Status | Keterangan |
|---|:---:|---|
| `package.json` & `package-lock.json` | **Diubah** | Menambahkan `"expo-clipboard": "~58.0.4"` melalui `npx expo install expo-clipboard`. |
| `app.json` | **Diubah** | Menautkan EAS project resmi `@roby7/CareFam` (`extra.eas.projectId`), menambahkan `ios.bundleIdentifier`, `android.package`, izin `POST_NOTIFICATIONS`, serta plugin `expo-notifications` (`defaultChannel`, `enableRemoteNotifications`, `enableBackgroundRemoteNotifications`). |
| `eas.json` | **Baru** | Konfigurasi profil EAS Build (`development`, `preview`, `production`) untuk membangun Development Build Android/iOS. |
| `services/pushNotificationService.ts` | **Baru** | Layanan cross-platform: validasi perangkat, Android Channel dengan fallback aman, Web Notification API, pembacaan `projectId` aktual, `registerForPushNotificationsAsync`, penyalinan token, dan pencatatan/validasi allowlist notifikasi masuk. |
| `app/push-notifications.tsx` | **Baru** | Layar UI Push Notification dinamis per platform (Android / iOS / Web): status prasyarat, registrasi token tersamar, salin token, ringkasan notifikasi terakhir diterima/dibuka, dan panduan Expo Push Tool. |
| `styles/userPushNotifications.styles.ts` | **Baru** | Styling layar Push Notification mengikuti design token CareFam (`constants/theme.ts`). |
| `app/_layout.tsx` | **Diubah** | Mendaftarkan route `push-notifications` dan menambahkan listener Foreground (`addNotificationReceivedListener`), Background (`addNotificationResponseReceivedListener`), serta Closed/Cold-Start (`getLastNotificationResponseAsync`) dengan cleanup `.remove()` dan allowlist routing aman. Foreground handler Naufal tetap dipertahankan satu kali. |
| `data/userDashboard.ts` | **Diubah** | Menambahkan kartu menu **Push Notification** (`/push-notifications`) di Dashboard User. |
| `docs/handoff/modul6-robi.md` | **Baru** | Dokumen handoff resmi ini untuk koordinasi tim (Naufal & Syahrial). |

> **Isolasi Modul 1–5 & Bagian Naufal:** Tidak mengubah `services/localNotificationService.ts`, `app/health-reminder.tsx`, Auth, Family, Medical Records, Hospital Finder, Emergency SOS, Weather, maupun Location.

---

## 4. Device Validation (`expo-device`)

Diimplementasikan melalui `validatePushDevice()` pada `services/pushNotificationService.ts`:
- Memeriksa `Platform.OS === 'web'` **lebih dahulu** karena pada Web, `Device.isDevice` selalu mengembalikan `true` (berdasarkan deklarasi `expo-device/build/Device.d.ts`).
- Memeriksa `!Device.isDevice` untuk mendeteksi emulator Android / simulator iOS.
- Jika bukan perangkat fisik Android/iOS, fungsi mengembalikan `isSupported: false` dengan pesan ramah dan menghentikan alur registrasi token dengan aman tanpa crash.

---

## 5. Android Notification Channel

Diimplementasikan melalui `configureAndroidPushChannelAsync()` pada `services/pushNotificationService.ts`:
- **Channel ID:** `carefam-push-alerts` (terpisah dari channel notifikasi lokal Naufal `carefam-reminders`).
- **Channel Name:** `Pemberitahuan Push CareFam`.
- **Konfigurasi SDK 58:**
  - `importance: Notifications.AndroidImportance.MAX`
  - `vibrationPattern: [0, 250, 250, 250]`
  - `enableVibrate: true`, `enableLights: true`, `lightColor: '#3B82F6'`, `showBadge: true`
  - Tidak mengirim `sound: 'default'` tanpa `audioAttributes` untuk menghindari *NullPointerException* native Android pada SDK 58 (Android 8+ otomatis memakai suara notifikasi sistem untuk channel `MAX`/`HIGH`).
- Dilewati dengan aman pada iOS dan Web; dilindungi `try/catch` dan flag sesi `isAndroidPushChannelReady`.

---

## 6. Alur Permission, Sumber `projectId`, & Registrasi Token

Fungsi utama: `registerForPushNotificationsAsync(options?: { forceRefresh?: boolean })` di `services/pushNotificationService.ts`.

### Urutan Eksekusi
1. **Validasi Perangkat:** Memanggil `validatePushDevice()`. Jika bukan perangkat fisik → status `'unsupported_device'`.
2. **Android Channel:** Memanggil `configureAndroidPushChannelAsync()` sebelum meminta izin (wajib untuk Android 13+).
3. **Permission:**
   - Cek status saat ini via `Notifications.getPermissionsAsync()`.
   - Jika belum `granted` dan `canAskAgain === true`, minta melalui `Notifications.requestPermissionsAsync()`.
   - Jika tetap ditolak → kembalikan status `'permission_denied'` beserta informasi `canAskAgain` agar UI menampilkan pesan yang sesuai (termasuk arahan membuka Pengaturan bila ditolak permanen).
4. **Sumber & Validasi `projectId` (`resolveExpoProjectId()`):**
   - Membaca `Constants.expoConfig?.extra?.eas?.projectId`, lalu fallback ke `Constants.easConfig?.projectId`.
   - Memvalidasi agar bukan string kosong atau placeholder (`your-project-id`).
   - **Status aktual saat ini:** Sudah terkonfigurasi resmi melalui `eas init --account roby7` pada `app.json` (`expo.extra.eas.projectId` untuk project `@roby7/CareFam`).
5. **Pencegahan Registrasi Berulang:**
   - Menggunakan cache sesi (`cachedRegistration`) dan proteksi *single in-flight promise* (`inFlightRegistrationPromise`) agar klik cepat/re-render tidak memicu permintaan token berulang, kecuali saat pengguna menekan **Segarkan Token** (`forceRefresh: true`).
6. **Pengambilan Token:**
   - Memanggil `Notifications.getExpoPushTokenAsync({ projectId })` di dalam `try/catch` dengan pemetaan error spesifik (jaringan/offline, Expo Go Android SDK 53+, FCM/FirebaseApp, dan `projectId`).
   - Token yang dikembalikan disamarkan dengan `maskExpoPushToken()` (format contoh tersamar: `ExponentPushToken[xxxx••••••••xxxx]`). **Tidak ada** pemanggilan `console.log` terhadap token penuh.

---

## 7. Layar UI Push Notification (`/push-notifications`)

File: `app/push-notifications.tsx` + `styles/userPushNotifications.styles.ts`.
- **Kartu Status Prasyarat:** Perangkat Fisik (`Device.isDevice`), Izin Notifikasi (diperiksa pasif saat layar dibuka via `getPushPermissionSnapshotAsync()`), Android Channel (`carefam-push-alerts`), dan status EAS `projectId`.
- **Tombol Aksi:** **Daftarkan Perangkat / Ambil Token**, serta tombol **Segarkan Token** dan **Salin Token** (`expo-clipboard`) saat token tersedia.
- **State Lengkap:** Loading (`ActivityIndicator`), Error/Warning banner, Success banner, dan kotak token tersamar.
- **Kontrak Payload Uji (Sinkron dengan Naufal & Syahrial):**
  ```json
  {
    "type": "health_reminder",
    "screen": "medical-records",
    "reminderKind": "remote_test"
  }
  ```
  *(Payload non-sensitif; tidak memuat token, koordinat rinci, atau data pribadi.)*

---

## 8. Status Konfigurasi FCM / APNs / EAS & Keamanan Kredensial

| Prasyarat | Status Aktual | Keterangan |
|---|:---:|---|
| Kode registrasi token, lifecycle listener, & UI dinamis per platform | **Selesai** | Mendukung Android, iOS, dan Web (Web Notification API fallback aman). |
| `expo.android.package` & `expo.ios.bundleIdentifier` (`app.json`) | **Sudah Dikonfigurasi** | `com.roby7.carefam` di `app.json` bersama plugin `expo-notifications`. |
| `eas.json` & `expo.extra.eas.projectId` | **Sudah Dikonfigurasi** | Tertaut resmi ke `@roby7/CareFam` via `eas init` (ID resmi di `app.json`). |
| `google-services.json` (konfigurasi klien Android) | **Perlu Setup Manual Firebase** | Diunduh dari Firebase Console untuk package `com.roby7.carefam`, lalu daftarkan path-nya di `expo.android.googleServicesFile`. |
| Firebase Service Account / Admin SDK JSON (FCM HTTP v1) | **Perlu Unggah Manual ke EAS** | **Kredensial sensitif**: diunggah via `npx eas credentials`, **dilarang** masuk ke source code, Git, screenshot, atau PDF. |
| APNs Key (`.p8`) Apple Developer (khusus iOS) | **Perlu Setup Manual Apple Developer** | Dikonfigurasi di EAS Credentials saat membangun Development Build iOS. |
| Development Build Android / iOS di perangkat fisik | **Perlu Dibangun & Diinstal** | Wajib untuk remote push Android pada Expo SDK 53+ (termasuk SDK 58), karena Expo Go Android tidak mendukung FCM remote push. |

---

## 9. Prosedur Pengujian Expo Push Tool (`https://expo.dev/notifications`)

1. Pastikan prasyarat pada Bagian 8 (`eas init`, `google-services.json`, FCM V1 Service Account pada EAS Credentials, dan Development Build Android / iOS perangkat fisik) sudah selesai disiapkan oleh pemilik project.
2. Jalankan aplikasi Development Build pada perangkat fisik (`npx expo start --dev-client`).
3. Login sebagai User → buka Dashboard → tekan kartu **Push Notification** (`/push-notifications`).
4. Tekan **Daftarkan Perangkat / Ambil Token** → izinkan notifikasi → tekan **Salin Token** (jangan tampilkan token penuh di screenshot/log).
5. Buka `https://expo.dev/notifications`, tempelkan token ke **Recipient**, isi **Title**, **Body**, dan **Data (JSON)** non-sensitif (lihat Bagian 7), lalu klik **Send a Notification**.
6. Amati penerimaan notifikasi pada perangkat fisik dalam kondisi **Foreground**, **Background**, dan **Terminated (ditutup)**, lalu catat hasil aktual (platform, versi OS, kondisi aplikasi, dan status pengiriman) dengan menyamarkan token.

---

## 10. Hasil Verifikasi & Pengujian Aktual

| Skenario Pengujian | Status Aktual | Catatan Jujur |
|---|:---:|---|
| TypeScript Check (`npx tsc --noEmit`) | **Lulus** | Exit code `0` di seluruh repository. |
| Audit Keamanan & Kualitas Kode | **Lulus** | 0 `any`, 0 `@ts-ignore`, 0 `as any`, 0 `console.log` token penuh, dan 0 kredensial/private key di repository. |
| Pemasangan `expo-clipboard` (`npx expo install`) | **Lulus** | Terpasang `~58.0.4` sesuai Expo SDK 58 tanpa perubahan versi SDK. |
| Uji Emulator / Simulator / Web (`Device.isDevice === false` / `web`) | **Siap Uji di Runtime** | Logika `validatePushDevice()` memblokir Web & emulator sebelum memanggil API native token. |
| Uji Permission Granted / Denied pada Perangkat Fisik | **Belum Diuji di Perangkat Fisik** | Perlu dijalankan langsung pada perangkat Android/iOS nyata. |
| Perolehan `ExponentPushToken` & Tombol Salin | **Siap Uji Ulang pada Perangkat Fisik** | `app.json` kini sudah memiliki EAS `projectId` valid dari `@roby7/CareFam`; jalankan ulang Metro (`npx expo start -c`). Untuk Android SDK 58 remote push penuh memerlukan FCM + Development Build. |
| Pengujian Push Jarak Jauh via Expo Push Tool (`https://expo.dev/notifications`) | **Belum Diuji di Perangkat Fisik (Menunggu FCM/APNs & Dev Build)** | Tidak diklaim berhasil sebelum FCM/APNs & Development Build aktif serta diuji langsung pada perangkat fisik. |
| Regresi Modul 1–5 & Notifikasi Lokal Naufal | **Lulus Static Check / Siap Uji Runtime** | Tidak mengubah file Modul 1–5 maupun `localNotificationService.ts` / `health-reminder.tsx`. |

---

## 11. Kendala & Rekomendasi Langkah Lanjutan
1. **Kendala Utama:** Repository saat ini belum terhubung ke EAS (`eas.json` dan `expo.extra.eas.projectId` belum ada) serta belum memiliki konfigurasi Firebase/FCM (`google-services.json` dan Service Account Key pada EAS Credentials) maupun *Development Build* Android untuk SDK 58.
2. **Langkah Lanjutan Tim (dengan izin pemilik akun Expo & Firebase):**
   - Tentukan `android.package` & `ios.bundleIdentifier` di `app.json`.
   - Jalankan `npx eas init` agar `projectId` aktual terisi otomatis di `app.json`.
   - Siapkan Firebase project → pasang `google-services.json` untuk build Android → unggah FCM V1 Service Account JSON melalui `npx eas credentials`.
   - Bangun Development Build (`npx eas build --profile development --platform android`) lalu jalankan pengujian nyata Expo Push Tool dan perbarui tabel Bagian 10 dengan hasil aktual (dengan token tetap disamarkan).
3. **Koordinasi untuk Syahrial (Listener & In-App Routing):**
   - Gunakan `app/push-notifications.tsx` untuk memperoleh token uji serta contoh payload `{ type: 'health_reminder', screen: 'medical-records', reminderKind: 'remote_test' }`.
   - Route aktual yang tersedia untuk allowlist routing: `/dashboard`, `/medical-records`, `/family`, `/health-reminder`, `/push-notifications`, `/hospital-finder`, `/emergency-sos`, `/education`.
