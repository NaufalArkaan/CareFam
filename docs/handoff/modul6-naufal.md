# Handoff Modul 6 — Naufal (Pemberitahuan Lokal & Terjadwal CareFam)

## 1. Identitas & Ringkasan Peran
- **Anggota:** Naufal
- **Modul:** Modul 6 — Push Notification (Bagian: **Pemberitahuan Lokal & Terjadwal — 5%**)
- **Tanggung Jawab:**
  1. Memasang dependency `expo-notifications` yang kompatibel dengan Expo SDK 58 via `npx expo install`.
  2. Mengonfigurasi `Notifications.setNotificationHandler` satu kali di tingkat aplikasi (di luar komponen React) menggunakan API resmi SDK 58.
  3. Membangun layanan dan UI **Pengingat Kesehatan (`/health-reminder`)** untuk notifikasi lokal instan dan notifikasi terjadwal (tertunda) yang relevan dengan tema CareFam, tanpa memuat data pribadi sensitif.
  4. Menyimpan string notification ID hasil `scheduleNotificationAsync`, mencegah jadwal duplikat saat tombol ditekan berulang, serta menyediakan pembatalan spesifik berdasarkan ID melalui `cancelScheduledNotificationAsync(id)`.
  5. Mendokumentasikan kontrak integrasi untuk Robi (Push Token & Remote Push) dan Syahrial (Listener & In-App Routing).

---

## 2. File & Route yang Dibuat / Diubah

| File | Status | Keterangan |
|---|:---:|---|
| `package.json` & `package-lock.json` | **Diubah** | Menambahkan `"expo-notifications": "~58.1.11"` melalui `npx expo install expo-notifications` (Expo SDK tetap `^58.0.22`). |
| `services/localNotificationService.ts` | **Baru** | Konfigurasi foreground handler terpusat, setup Android channel lokal, pemeriksaan/permintaan izin notifikasi, penjadwalan instan & tertunda, pengecekan jadwal pending, dan pembatalan spesifik berdasarkan ID. |
| `app/_layout.tsx` | **Diubah** | Memanggil `configureForegroundNotificationHandler()` satu kali pada tingkat modul root (di luar komponen React) dan mendaftarkan `<Stack.Screen name="health-reminder" options={{ title: "Pengingat Kesehatan" }} />`. |
| `data/userDashboard.ts` | **Diubah** | Mengaktifkan kartu **Health Reminder & Monitoring** (`/health-reminder`) dari status `'soon'` menjadi `'active'`. |
| `app/health-reminder.tsx` | **Baru** | Layar UI Pengingat Kesehatan CareFam (status izin, pilihan topik pengingat, notifikasi lokal instan, penjadwalan tertunda, tampilan ID & countdown aktif, serta tombol pembatalan spesifik). |
| `styles/userHealthReminder.styles.ts` | **Baru** | Styling responsif konsisten dengan design token CareFam (`constants/theme.ts`). |
| `docs/handoff/modul6-naufal.md` | **Baru** | Dokumen handoff resmi ini untuk Robi dan Syahrial. |

### Route Aktual
- **Route User:** `/health-reminder` (`app/health-reminder.tsx`), diakses melalui kartu **Health Reminder & Monitoring** pada Dashboard User (`/dashboard`) dan otomatis terlindungi Auth Guard di `app/_layout.tsx`.

---

## 3. Foreground Handler (Tingkat Aplikasi)

Dikonfigurasi **satu kali** di luar komponen React melalui pemanggilan `configureForegroundNotificationHandler()` pada level modul root [app/_layout.tsx](file:///c:/Pelajaran-Kuliah-UMM/Pemrograman%20Mobile/Praktikum/CareFam/app/_layout.tsx):

```typescript
export function configureForegroundNotificationHandler(): void {
  if (isForegroundHandlerConfigured || Platform.OS === 'web') {
    return;
  }

  Notifications.setNotificationHandler({
    handleNotification: async (): Promise<Notifications.NotificationBehavior> => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  isForegroundHandlerConfigured = true;
}
```

- Menggunakan properti resmi SDK 58 (`shouldShowBanner` & `shouldShowList`, bukan `shouldShowAlert` yang deprecated).
- Guard `isForegroundHandlerConfigured` menjamin tidak ada handler duplikat.

---

## 4. Fungsi Schedule, Trigger, Notification ID, & Cancel

Seluruh fungsi didefinisikan di `services/localNotificationService.ts`:

1. **Android Local Channel (`ensureLocalNotificationChannelAsync`):**
   - Membuat channel `carefam-reminders` dengan `AndroidImportance.HIGH`, `vibrationPattern: [0, 200, 120, 200]`, dan `lightColor: '#2563EB'` (tanpa mengirim `sound: 'default'` karena Android otomatis memakai suara default dan mencegah `NullPointerException` native).
   - Dibungkus `try/catch` dengan fallback aman ke channel default perangkat jika runtime tertentu menolaknya.
2. **Notifikasi Lokal Instan (`sendInstantLocalNotification`):**
   - Memanggil `Notifications.scheduleNotificationAsync(...)` dengan `trigger: null` (atau `{ channelId: LOCAL_REMINDER_CHANNEL_ID }` di Android saat channel siap).
   - Mengembalikan `Promise<string>` berupa notification ID.
3. **Notifikasi Lokal Tertunda (`scheduleDelayedLocalNotification`):**
   - Memanggil `Notifications.scheduleNotificationAsync(...)` dengan `TimeIntervalTriggerInput`:
     ```typescript
     const trigger: Notifications.TimeIntervalTriggerInput = {
       type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
       seconds: Math.round(delaySeconds),
       repeats: false,
       ...(Platform.OS === 'android' && isChannelReady
         ? { channelId: LOCAL_REMINDER_CHANNEL_ID }
         : {}),
     };
     ```
   - Opsi jeda waktu di UI: `5 detik`, `10 detik`, `30 detik`, `60 detik`.
   - Mengembalikan `Promise<string>` berupa notification ID yang disimpan pada state `activeScheduled`.
4. **Cek Jadwal Aktif (`isNotificationStillScheduledAsync`):**
   - Memeriksa antrean OS via `Notifications.getAllScheduledNotificationsAsync()` untuk memastikan ID masih aktif sebelum mencegah jadwal duplikat.
5. **Pembatalan Spesifik Berdasarkan ID (`cancelLocalNotificationById`):**
   - Memanggil `Notifications.cancelScheduledNotificationAsync(trimmedId)`.
   - **Tidak** menggunakan `cancelAllScheduledNotificationsAsync()`, sehingga notifikasi lain milik pengguna tetap aman.

---

## 5. State UI, Permission, Error Handling, & Anti-Duplikat

### A. State di `app/health-reminder.tsx`
- `permissionState: 'granted' | 'denied' | 'undetermined'` — diperiksa secara pasif saat layar dibuka via `getPermissionsAsync()` tanpa memunculkan popup otomatis.
- `selectedPresetId: ReminderCategory` — pilihan 3 topik relevan CareFam (`medical_review`, `medication_check`, `family_checkup`).
- `selectedDelaySeconds: number` — pilihan durasi tunda (default `10` detik).
- `activeScheduled: ActiveScheduledReminder | null` — menyimpan `{ id, title, category, delaySeconds, scheduledForTimestamp }` hasil `scheduleNotificationAsync`.
- `remainingSeconds: number` — countdown real-time 1 detik untuk jadwal yang masih berjalan.
- `lastInstantId: string | null` — menyimpan ID terakhir notifikasi lokal instan.
- `isProcessing: boolean` & `isProcessingRef` — indikator loading + proteksi klik ganda.
- `statusMessage: string | null` & `errorMessage: string | null` — feedback hasil dan error.

### B. Alur Permission & Error Handling
- `ensureNotificationPermissionAsync()` mengecek `getPermissionsAsync()` terlebih dahulu.
- Hanya memanggil `requestPermissionsAsync()` jika status belum `'granted'` dan `canAskAgain === true` (tidak meminta izin berulang tanpa alasan).
- Jika izin ditolak, UI menampilkan badge **Izin Ditolak** serta banner pesan yang jelas (termasuk arahan membuka Pengaturan bila ditolak permanen) tanpa crash.
- Jika dijalankan pada Web, fungsi mengembalikan pesan ramah bahwa notifikasi lokal hanya didukung pada perangkat Android/iOS.

### C. Pencegahan Jadwal Duplikat
1. `isProcessingRef` mencegah klik berulang saat proses async masih berjalan.
2. Selama `activeScheduled` masih aktif (`remainingSeconds > 0`), tombol **Jadwalkan** dan chip durasi dinonaktifkan sementara hingga jadwal terkirim atau dibatalkan oleh pengguna.
3. Handler juga memverifikasi status antrean OS via `isNotificationStillScheduledAsync(activeScheduled.id)` sebelum membuat jadwal baru.

---

## 6. Kontrak Koordinasi untuk Robi & Syahrial

### Untuk Robi (Pendaftaran Token Push & Uji Push Jarak Jauh)
- Package `expo-notifications` (`~58.1.11`), `expo-device` (`~58.0.5`), dan `expo-constants` (`~58.0.14`) sudah terpasang di `package.json`.
- `Notifications.setNotificationHandler` **sudah terkonfigurasi satu kali** di `app/_layout.tsx` melalui `configureForegroundNotificationHandler()`. Robi **tidak perlu** memanggil `setNotificationHandler` ulang agar tidak terjadi handler ganda.

### Untuk Syahrial (Penerima Pemberitahuan & Perutean Dalam Aplikasi)
Seluruh notifikasi lokal CareFam mengirim payload bertipe `LocalReminderPayload` tanpa informasi pribadi sensitif:

```json
{
  "type": "health_reminder",
  "screen": "medical-records",
  "reminderKind": "scheduled",
  "category": "medical_review"
}
```

Nilai `screen` yang valid dari pengingat lokal Naufal sesuai allowlist route aktual CareFam:
- `"medical-records"` → `/medical-records`
- `"health-reminder"` → `/health-reminder`
- `"family"` → `/family`

---

## 7. Skenario Uji & Hasil Verifikasi Aktual

### Catatan Bug yang Ditemukan & Diperbaiki Saat Uji Perangkat
- Pada uji pertama di Android Expo Go, `setNotificationChannelAsync` sempat melempar `NullPointerException: Attempt to invoke virtual method 'java.lang.Class java.lang.Object.getClass()' on a null object reference` karena parameter `sound: 'default'` dikirim tanpa `audioAttributes`.
- **Perbaikan:** Menghapus `sound: 'default'` dari konfigurasi channel (Android memakai suara default secara otomatis) dan menambahkan fallback `try/catch` ke channel default OS.

### Tabel Hasil Pengujian Aktual

| Skenario Uji | Status Aktual | Catatan |
|---|:---:|---|
| TypeScript Check (`npx tsc --noEmit`) | **Lulus** | Exit code `0`, bebas `any`, `@ts-ignore`, `as any`, dan `console.log`. |
| Pemasangan `expo-notifications` (`npx expo install`) | **Lulus** | Terpasang `~58.1.11` sesuai Expo SDK 58. |
| Notifikasi Lokal & Foreground Handler pada Android Expo Go | **Lulus (Diuji Pengguna)** | Status izin `Diizinkan` tampil di UI; setelah perbaikan `setNotificationChannelAsync`, pemicuan notifikasi pada perangkat Android Expo Go dikonfirmasi berhasil oleh Naufal. |
| Pembatalan Spesifik Berdasarkan ID (`cancelScheduledNotificationAsync`) | **Siap Uji / Verifikasi Lanjut Sebelum Demo** | Kode memanggil `cancelScheduledNotificationAsync(id)` dengan ID tersimpan & memperbarui UI; pastikan diuji langsung sebelum demo (jadwalkan 30 detik → tekan **✕ Batalkan Pengingat Terjadwal Ini** → tunggu 30 detik untuk memastikan notifikasi tidak muncul). |
| Izin Notifikasi Ditolak | **Siap Uji / Verifikasi Lanjut Sebelum Demo** | Dapat diuji dengan mencabut izin notifikasi Expo Go di Pengaturan Android lalu menekan tombol di `/health-reminder`. |
| Pencegahan Jadwal Duplikat | **Siap Uji / Verifikasi Lanjut Sebelum Demo** | Tombol jadwalkan terkunci selama jadwal aktif berjalan dan dilindungi `isProcessingRef`. |
| Regresi Modul 1–5 | **Siap Uji / Verifikasi Lanjut Sebelum Demo** | Tidak mengubah logika Auth, Family, Medical Records, Weather, Location, maupun Haptics/SOS; lakukan pengecekan cepat menyeluruh sebelum pekan demo. |

---

## 8. Latihan Modifikasi Cepat (Persiapan Tantangan Live Code)
1. **Menambah Opsi Jeda Waktu Baru:**
   - Buka `app/health-reminder.tsx`, tambahkan angka detik baru (misal `15` atau `120`) pada array `DELAY_OPTIONS_SECONDS`.
2. **Menambah Preset Topik Pengingat CareFam:**
   - Buka `app/health-reminder.tsx` dan tambahkan entri baru pada `REMINDER_PRESETS` (serta union `ReminderCategory` di `services/localNotificationService.ts` bila membuat kategori baru).
3. **Mengubah Perilaku Suara pada Foreground Handler:**
   - Buka `services/localNotificationService.ts`, ubah `shouldPlaySound: true` menjadi `false` di dalam `configureForegroundNotificationHandler()` untuk mendemonstrasikan kontrol `setNotificationHandler`.
