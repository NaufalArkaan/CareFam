# Handoff Modul 5 — Naufal (Expo Location / GPS pada CareFam)

## 1. Identitas & Ringkasan Peran
- **Anggota:** Naufal
- **Modul:** Modul 5 — Native Device Access (`expo-location`)
- **Tanggung Jawab:**
  1. Memasang dependency `expo-location` yang kompatibel dengan Expo SDK 58 melalui `npx expo install`.
  2. Mengonfigurasi izin foreground-only pada `app.json` tanpa background tracking.
  3. Mengimplementasikan logika foreground permission, pemeriksaan layanan GPS, pengambilan koordinat sekali pakai (`getCurrentPositionAsync`), state bertipe resmi (`Location.LocationObject | null`), serta penanganan error dan retry pada custom hook `hooks/useCurrentLocation.ts`.
  4. Membangun komponen UI `LocationCard` sesuai theme CareFam dengan conditional rendering saat lokasi masih `null`, serta mengintegrasikannya pada route User Dashboard (`app/dashboard.tsx`).
  5. Menjaga seluruh fitur Modul 1–4 tetap utuh dan tidak mengirim koordinat ke Supabase/server.

---

## 2. File yang Dibuat & Diubah

| File | Status | Keterangan |
|---|:---:|---|
| `package.json` & `package-lock.json` | **Diubah** | Menambahkan dependency `"expo-location": "~58.0.23"` via `npx expo install expo-location`. |
| `app.json` | **Diubah** | Menambahkan config plugin `expo-location` khusus foreground (`locationWhenInUsePermission`), dengan semua flag background secara eksplisit `false`. |
| `hooks/useCurrentLocation.ts` | **Baru** | Custom hook `useCurrentLocation()` dan helper `getPermissionStatusLabel()` untuk alur permission foreground, cek layanan GPS, pengambilan posisi, dan pemetaan error. |
| `components/cards/LocationCard.tsx` | **Baru** | Komponen UI kartu lokasi CareFam yang menampilkan status permission, conditional rendering saat `location === null`, `latitude`, `longitude`, `accuracy` (meter), loading, error, tombol **Ambil Lokasi Saya**, **Ambil Ulang Lokasi**, dan **Coba Lagi**. |
| `app/dashboard.tsx` | **Diubah** | Menyematkan `<LocationCard />` pada seksi **Lokasi Perangkat** di area User Dashboard (`/dashboard`) tepat di bawah `WeatherCard`. |
| `docs/handoff/modul5-naufal.md` | **Baru** | Dokumen handoff resmi ini untuk koordinasi dengan Robi dan penyusunan PDF oleh Syahrial. |

---

## 3. Route & Dependency

### A. Route User yang Digunakan
- **Route aktual:** `/dashboard` (`app/dashboard.tsx`), berada di area privat User yang sudah dilindungi oleh `AuthProvider` dan Route Protection Guard di `app/_layout.tsx`.
- Tidak menambah route baru dan tidak mengubah konfigurasi `<Stack.Screen>` maupun Auth Guard.

### B. Dependency yang Dipasang
- **Perintah instalasi:** `npx expo install expo-location`
- **Versi terpasang:** `"expo-location": "~58.0.23"` (sesuai Expo SDK `^58.0.22`, tanpa upgrade/downgrade SDK).

---

## 4. API Permission & Lokasi yang Digunakan

Seluruh API berasal dari `expo-location` (`import * as Location from 'expo-location'`):

1. **`Location.requestForegroundPermissionsAsync()`**
   - Dipanggil **hanya saat pengguna menekan tombol** (tidak otomatis saat aplikasi/halaman dibuka).
   - Mengembalikan `LocationPermissionResponse` (`status`, `canAskAgain`).
   - Tidak menggunakan `requestBackgroundPermissionsAsync()`.
2. **`Location.hasServicesEnabledAsync()`**
   - Memeriksa apakah layanan lokasi (GPS) di perangkat sedang aktif sebelum mengambil posisi.
3. **`Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })`**
   - Mengambil koordinat terkini **satu kali** (one-time foreground request).
   - Tidak menggunakan polling interval, `watchPositionAsync`, atau background tracking (`startLocationUpdatesAsync`).
   - Data koordinat hanya disimpan di state lokal UI dan **tidak** dikirim ke Supabase atau server eksternal.

---

## 5. State, Tipe Data Resmi, & Conditional Rendering

Di dalam `hooks/useCurrentLocation.ts` (tanpa `any`, `@ts-ignore`, atau `as any`):

```typescript
const [location, setLocation] = useState<Location.LocationObject | null>(null);
const [permissionStatus, setPermissionStatus] =
  useState<Location.PermissionStatus | null>(null);
const [canAskAgain, setCanAskAgain] = useState<boolean>(true);
const [isLoading, setIsLoading] = useState<boolean>(false);
const [errorMessage, setErrorMessage] = useState<string | null>(null);
```

Di dalam `components/cards/LocationCard.tsx`:
- **Status Permission:** Ditampilkan sebagai badge warna adaptif melalui `getPermissionStatusLabel(permissionStatus)` (`Belum Diminta`, `Diizinkan (Foreground)`, `Ditolak`, `Belum Ditentukan`).
- **Saat `isLoading === true`:** Menampilkan `<ActivityIndicator />` + pesan loading dan menonaktifkan tombol submit untuk mencegah multiple submission.
- **Saat `!isLoading && errorMessage !== null`:** Menampilkan kotak error ramah dan tombol **Coba Lagi**.
- **Saat `!isLoading && !errorMessage && location === null`:** Conditional rendering empty state bahwa lokasi belum diambil, disertai tombol **Ambil Lokasi Saya**.
- **Saat `!isLoading && !errorMessage && location !== null`:** Menampilkan:
  - `location.coords.latitude.toFixed(6)`
  - `location.coords.longitude.toFixed(6)`
  - `location.coords.accuracy !== null ? '±' + Math.round(location.coords.accuracy) + ' meter' : 'Tidak tersedia'`
  - Jam pembaruan lokal dari `location.timestamp`
  - Tombol **Ambil Ulang Lokasi**.

---

## 6. Penanganan Error (Error Handling)

1. **Izin Ditolak (`status !== Location.PermissionStatus.GRANTED`):**
   - Proses langsung dihentikan sebelum memanggil GPS.
   - Jika `canAskAgain === true`: menampilkan pesan penolakan dan pengguna dapat menekan **Coba Lagi**.
   - Jika `canAskAgain === false`: menampilkan arahan agar pengguna mengaktifkan izin lokasi melalui Pengaturan perangkat.
2. **Layanan GPS Mati (`hasServicesEnabledAsync() === false`):**
   - Menampilkan pesan untuk menyalakan GPS perangkat lalu menekan **Coba Lagi**.
3. **Error Runtime / Timeout API (`catch`):**
   - Diterjemahkan oleh helper `parseLocationError(error: unknown)` menjadi pesan bahasa Indonesia yang jelas tanpa membuat aplikasi crash.
4. **Proteksi Lifecycle & Double-Tap:**
   - `isLoadingRef` mencegah request ganda saat tombol ditekan berulang.
   - `isMountedRef` mencegah pembaruan state jika pengguna keluar dari layar sebelum request GPS selesai.
   - Blok `finally` menjamin `isLoading` selalu kembali `false`.

---

## 7. Panduan Cara Pengujian pada Perangkat (Expo Go / Device / Emulator)

1. Jalankan aplikasi:
   ```bash
   npx expo start -c
   ```
2. Login ke akun User CareFam hingga masuk ke halaman `/dashboard`.
3. Pastikan saat halaman `/dashboard` pertama kali dibuka:
   - Dialog izin lokasi **tidak** muncul otomatis.
   - Kartu **Lokasi Saya (GPS)** menampilkan status `Belum Diminta`, teks panduan conditional rendering (`location === null`), dan tombol **Ambil Lokasi Saya**.
4. **Skenario 1 — Izin Ditolak:**
   - Tekan **Ambil Lokasi Saya** → pilih **Tolak / Deny** pada dialog OS.
   - Pastikan status berubah menjadi `Ditolak`, muncul kotak peringatan ramah, tombol **Coba Lagi** tampil, dan aplikasi tidak crash.
5. **Skenario 2 — Izin Diberikan & Pengambilan Lokasi:**
   - Tekan **Coba Lagi** (atau aktifkan izin di Pengaturan jika ditolak permanen) → pilih **Saat aplikasi digunakan / While using the app**.
   - Pastikan indikator loading tampil, lalu koordinat **Latitude**, **Longitude**, dan **Akurasi (± meter)** muncul, serta status berubah menjadi `Diizinkan (Foreground)`.
6. **Skenario 3 — GPS Mati & Retry:**
   - Matikan GPS/Location di perangkat → tekan **Ambil Ulang Lokasi**.
   - Pastikan pesan error GPS mati tampil tanpa crash. Nyalakan GPS kembali → tekan **Coba Lagi** → koordinat berhasil diperbarui.
7. **Skenario 4 — Regresi Modul 1–4:**
   - Pastikan Login/Logout (Supabase Auth + SecureStore), Route Guard, Family Management (`/family`), Medical Records, Education, dan Weather Card tetap berfungsi normal.

---

## 8. Hasil Verifikasi Aktual

| Jenis Pemeriksaan | Status | Catatan Aktual |
|---|:---:|---|
| Instalasi `expo-location` (`npx expo install expo-location`) | **Lulus** | Terpasang `expo-location@~58.0.23` sesuai Expo SDK 58 tanpa error. |
| TypeScript Check (`npx tsc --noEmit`) | **Lulus** | Exit code `0`, nol error tipe, bebas `any`, `@ts-ignore`, dan `as any`. |
| Audit Kebersihan Kode | **Lulus** | Tidak ada `console.log` tertinggal, tidak ada background permission/tracking, tidak mengirim koordinat ke server. |
| Uji Perangkat Fisik / Expo Go (izin pertama kali, ditolak, diberikan, GPS mati, retry, regresi visual Modul 1–4) | **Belum Dijalankan di Sesi Terminal Ini** | Lingkungan terminal tidak memiliki akses perangkat/GPS fisik. Perlu dijalankan langsung oleh Naufal pada perangkat Android/iOS (Expo Go) atau emulator sebelum dicantumkan sebagai hasil uji perangkat di PDF Syahrial. |

---

## 9. Catatan untuk Tim (Robi & Syahrial)
- **Untuk Robi (`expo-haptics`):** Komponen `LocationCard.tsx` dan hook `useCurrentLocation.ts` terpisah rapi sehingga tidak bentrok dengan integrasi `expo-haptics`. Jika ingin menambahkan haptic feedback di tombol penting lain atau di tombol lokasi, silakan koordinasi agar tidak terjadi konflik edit pada `app/dashboard.tsx`.
- **Untuk Syahrial (PDF Dokumentasi 5–10 Halaman):** Source code final bagian Naufal berada di `hooks/useCurrentLocation.ts`, `components/cards/LocationCard.tsx`, `app/dashboard.tsx`, dan `app.json`. Pastikan screenshot dan hasil uji perangkat pada PDF diambil dari pengujian nyata di Expo Go / device.

---

## 10. Latihan Modifikasi Cepat (Persiapan Live Code 5 Menit)
1. **Mengubah Tingkat Akurasi GPS:**
   - Buka `hooks/useCurrentLocation.ts`, ubah `accuracy: Location.Accuracy.Balanced` menjadi `Location.Accuracy.High`.
2. **Mengubah Jumlah Digit Desimal Koordinat:**
   - Buka `components/cards/LocationCard.tsx`, ubah `.toFixed(6)` menjadi `.toFixed(4)` pada tampilan Latitude dan Longitude.
3. **Menampilkan Altitude (Ketinggian):**
   - Buka `components/cards/LocationCard.tsx`, tambahkan tampilan `location.coords.altitude !== null ? `${location.coords.altitude.toFixed(1)} m` : 'Tidak tersedia'`.
