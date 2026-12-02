# Handoff Modul 5 — Robi (Expo Haptics pada CareFam)

## 1. Identitas & Ringkasan Peran
- **Anggota:** Robi
- **Modul:** Modul 5 — Native Device Access (Library Tambahan: `expo-haptics`)
- **Tanggung Jawab:**
  1. Memasang dependency `expo-haptics` yang kompatibel dengan Expo SDK 58 melalui `npx expo install` tanpa upgrade/downgrade SDK.
  2. Memverifikasi deklarasi API & enum resmi pada versi aktual (`expo-haptics@58.0.8`) agar tidak menggunakan API/enum *deprecated*.
  3. Membangun modul utilitas terpusat `utils/haptics.ts` dengan proteksi `try/catch` (kebal crash jika perangkat/web/emulator tidak mendukung haptic) serta bebas `any`, `@ts-ignore`, dan `as any`.
  4. Mengintegrasikan umpan balik haptic ke aksi penting yang benar-benar sudah tersedia pada CareFam (tanpa mengubah logika bisnis, tanpa mengirim alert SOS palsu, dan tanpa menyentuh fitur `expo-location` milik Naufal).
  5. Memastikan setiap pemicu haptic didampingi indikator visual yang jelas (badge, highlight chip/tombol, loading, `Alert`, atau transisi layar) serta tidak terpicu berulang akibat re-render.

---

## 2. Dependency & Versi Aktual

| Item | Nilai Aktual |
| :--- | :--- |
| **Perintah Instalasi** | `npx expo install expo-haptics` |
| **Versi di `package.json`** | `"expo-haptics": "~58.0.8"` |
| **Versi Terpasang (`node_modules`)** | `58.0.8` |
| **Expo SDK Project** | `expo: ^58.0.22` (React Native `0.88.1`, TypeScript `~6.0.3`, `strict: true`) |
| **Konfigurasi Tambahan** | Tidak memerlukan perubahan manual pada `app.json` (permission `android.permission.VIBRATE` ditangani otomatis oleh modul `expo-haptics`; iOS memakai Taptic Engine). |

---

## 3. File yang Dibuat & Diubah

| File | Status | Keterangan |
| :--- | :---: | :--- |
| `package.json` & `package-lock.json` | **Diubah** | Menambahkan dependency `"expo-haptics": "~58.0.8"`. |
| `utils/haptics.ts` | **Baru** | Helper haptic terpusat (`triggerSelectionHaptic`, `triggerLightImpact`, `triggerMediumImpact`, `triggerHeavyImpact`, `triggerSuccessHaptic`, `triggerWarningHaptic`, `triggerErrorHaptic`) dengan proteksi `try/catch`. |
| `app/family/index.tsx` | **Diubah** | Integrasi `triggerSelectionHaptic` saat mengganti profil anggota dipantau, `triggerLightImpact` saat menekan `+ Tambah Anggota`, serta penambahan label status visual `✓ Dipantau: Nama (Hubungan)` di bagian atas daftar. |
| `app/family/add.tsx` | **Diubah** | Integrasi `triggerSelectionHaptic` pada chip Hubungan Keluarga, `triggerWarningHaptic` saat validasi gagal, `triggerSuccessHaptic` saat simpan berhasil, serta penambahan konfirmasi visual `Alert` saat anggota baru berhasil disimpan. |
| `app/admin/sos.tsx` | **Diubah** | Integrasi `triggerHeavyImpact` pada tombol kontak darurat (`handleCallPhone`), `triggerSelectionHaptic` pada tombol opsi status respon SOS, serta `triggerMediumImpact` → `triggerSuccessHaptic` / `triggerErrorHaptic` pada tombol simpan pembaruan respon SOS (`handleSaveStatus`). |
| `docs/handoff/modul5-robi.md` | **Baru** | Dokumen handoff resmi untuk koordinasi tim dan referensi penyusunan PDF oleh Syahrial. |

> **Catatan Isolasi Fitur:** File milik Naufal (`hooks/useCurrentLocation.ts`, `components/cards/LocationCard.tsx`, `app/dashboard.tsx`, `app.json`) serta fitur Modul 1–4 (`AuthContext.tsx`, `LoginForm.tsx`, `WeatherCard.tsx`, dll.) **tidak diubah**.

---

## 4. API & Enum `expo-haptics` yang Digunakan

Seluruh API diverifikasi langsung dari `node_modules/expo-haptics/build/Haptics.d.ts` dan `Haptics.types.d.ts` (`expo-haptics@58.0.8`):

1. **`Haptics.selectionAsync(): Promise<void>`**
   - Dibungkus oleh `triggerSelectionHaptic()`.
   - Digunakan untuk pergantian pilihan UI yang halus (profil dipantau, chip hubungan, status respon SOS).
2. **`Haptics.impactAsync(style?: Haptics.ImpactFeedbackStyle): Promise<void>`**
   - Enum resmi (non-deprecated):
     - `Haptics.ImpactFeedbackStyle.Light` (`triggerLightImpact()`) → aksi tombol utama non-destruktif.
     - `Haptics.ImpactFeedbackStyle.Medium` (`triggerMediumImpact()`) → konfirmasi aksi simpan penting.
     - `Haptics.ImpactFeedbackStyle.Heavy` (`triggerHeavyImpact()`) → feedback lebih tegas khusus pada aksi konteks darurat SOS.
3. **`Haptics.notificationAsync(type?: Haptics.NotificationFeedbackType): Promise<void>`**
   - Enum resmi (non-deprecated):
     - `Haptics.NotificationFeedbackType.Success` (`triggerSuccessHaptic()`) → setelah data berhasil disimpan.
     - `Haptics.NotificationFeedbackType.Warning` (`triggerWarningHaptic()`) → saat validasi form wajib belum lengkap.
     - `Haptics.NotificationFeedbackType.Error` (`triggerErrorHaptic()`) → saat penyimpanan ke server gagal.

---

## 5. Pemetaan Aksi Pemicu & Feedback Visual

> **Catatan Audit Emergency SOS:** Pada sisi User (`data/userDashboard.ts`), menu `Emergency SOS` (`/emergency-sos`) masih berstatus `'soon'` dan halaman kirim SOS User belum tersedia. Sesuai `docs/SPEC-MODUL-5.md`, implementasi **tidak** mengarang alur bisnis SOS baru atau mengirim alert palsu, melainkan memakai aksi nyata non-destruktif di **Family Management** (sisi User) dan aksi darurat yang sudah ada di **SOS Monitoring** (sisi Admin).

| Layar | Aksi Pemicu (Handler) | API / Enum Haptics | Feedback Visual Pendamping |
| :--- | :--- | :--- | :--- |
| `app/family/index.tsx` | Pilih profil anggota (`handleSelectMember`, hanya jika ID berbeda) | `selectionAsync()` | Border kartu aktif, badge `Dipantau`, `✓ Profil Aktif Dipantau`, dan label status atas `✓ Dipantau: Nama (Hubungan)` |
| `app/family/index.tsx` | Tekan `+ Tambah Anggota` (`handleAddMember`) | `impactAsync(ImpactFeedbackStyle.Light)` | Navigasi ke form `/family/add` |
| `app/family/add.tsx` | Pilih chip Hubungan Keluarga (`onPress`, hanya jika nilai berbeda) | `selectionAsync()` | Highlight warna chip terpilih (`chipSelected`) |
| `app/family/add.tsx` | Submit form dengan field wajib kosong (`handleSubmit`) | `notificationAsync(NotificationFeedbackType.Warning)` | Banner `errorBox` pesan validasi |
| `app/family/add.tsx` | Simpan anggota berhasil (`handleSubmit`) | `notificationAsync(NotificationFeedbackType.Success)` | `ActivityIndicator` loading + `Alert` konfirmasi berhasil + navigasi kembali ke daftar terbaru |
| `app/admin/sos.tsx` | Tekan nomor telepon darurat pelapor (`handleCallPhone`) | `impactAsync(ImpactFeedbackStyle.Heavy)` | Membuka dialer OS (`tel:`) atau fallback `Alert` kontak darurat |
| `app/admin/sos.tsx` | Pilih opsi Status Respon SOS (`onPress`, hanya jika status berbeda) | `selectionAsync()` | Highlight tombol status aktif (`statusOptionButtonActive`) |
| `app/admin/sos.tsx` | Simpan pembaruan respon SOS (`handleSaveStatus`) | `impactAsync(Medium)` → `notificationAsync(Success)` / `notificationAsync(Error)` | `ActivityIndicator` tombol + `Alert` sukses/gagal + refresh daftar SOS |

---

## 6. Mekanisme Keamanan, Anti Re-render, & Error Handling

1. **Bebas Crash (`try/catch`):** Setiap fungsi di `utils/haptics.ts` membungkus pemanggilan `await Haptics.*` di dalam `try { ... } catch { ... }` sehingga kegagalan native/hardware, mode hening/Low Power Mode iOS, emulator tanpa motor getar, maupun browser Web yang menolak Web Vibration API tidak akan mengganggu fungsi tombol utama.
2. **Tidak Terpicu Akibat Re-render:** Seluruh panggilan haptic ditempatkan secara eksklusif di dalam event handler interaksi pengguna (`onPress` / handler submit), **bukan** di dalam `useEffect` atau body render. Untuk seleksi berulang, dicek dulu apakah nilai benar-benar berubah (`id !== selectedMemberId`, `relationship !== option`, `editStatus !== stat`).
3. **Strict TypeScript:** Tidak ada penggunaan `any`, `@ts-ignore`, atau `as any` pada seluruh kode yang dibuat dan diubah.

---

## 7. Panduan Cara Pengujian (Perangkat Fisik & Regresi)

1. Jalankan server Expo:
   ```bash
   npx expo start -c
   ```
2. **Uji Haptic pada Perangkat Fisik (Expo Go Android / iOS):**
   *(Pastikan mode getar / System Haptics aktif dan Low Power Mode mati pada perangkat uji.)*
   - **Skenario 1 — Family Management (`/family`):**
     - Login sebagai User → buka **Family Management**.
     - Tekan tombol **Pilih untuk Dipantau** pada anggota lain → rasakan getaran seleksi halus (`selectionAsync`) sekaligus pastikan border kartu, badge `Dipantau`, dan label atas `✓ Dipantau: ...` berubah.
     - Tekan **+ Tambah Anggota** → rasakan impact ringan (`Light`) dan pastikan halaman `/family/add` terbuka.
   - **Skenario 2 — Form Tambah Anggota (`/family/add`):**
     - Pilih beberapa chip **Hubungan Keluarga** → rasakan getaran seleksi halus (`selectionAsync`) dan pastikan warna chip berpindah.
     - Tekan **Simpan Anggota** saat field wajib masih kosong → rasakan notifikasi peringatan (`Warning`) bersamaan dengan munculnya kotak error validasi merah.
     - Lengkapi data lalu tekan **Simpan Anggota** → rasakan notifikasi sukses (`Success`) bersamaan dengan munculnya `Alert` berhasil dan kembalinya layar ke `/family` dengan anggota baru tampil.
   - **Skenario 3 — Admin SOS Monitoring (`/admin/sos`):**
     - Login sebagai Admin → buka **SOS Monitoring**.
     - Tekan pill nomor telepon pelapor → rasakan impact tegas (`Heavy`) sebelum dialer telepon terbuka (tidak mengirim alert SOS palsu).
     - Buka **Detail & Tindak Lanjut**, ganti pilihan status respon → rasakan `selectionAsync` bersamaan dengan highlight tombol.
     - Tekan **Simpan Pembaruan Respon SOS** → rasakan impact sedang (`Medium`), lalu notifikasi sukses (`Success`) bersamaan dengan `Alert` sukses.
3. **Uji Ketahanan (Non-Crash) pada Web / Emulator:**
   - Jalankan aplikasi di browser (`npx expo start --web`) atau emulator tanpa motor getar.
   - Ulangi skenario 1–3 → pastikan seluruh fungsi tombol tetap berjalan normal tanpa error atau crash.
4. **Uji Regresi Modul 1–4 & Location Naufal:**
   - Pastikan Login/Logout (Supabase Auth + SecureStore), Route Guard, Weather Card, dan kartu **Lokasi Saya (GPS)** milik Naufal (`Ambil Lokasi Saya`) tetap berfungsi normal.

---

## 8. Hasil Verifikasi Aktual

| Jenis Pemeriksaan | Status | Catatan Aktual |
| :--- | :---: | :--- |
| Instalasi `expo-haptics` (`npx expo install expo-haptics`) | **Lulus** | Terpasang `expo-haptics@~58.0.8` (aktual `58.0.8`) sesuai Expo SDK 58 tanpa konflik dependency. |
| Verifikasi Deklarasi API (`Haptics.d.ts` & `Haptics.types.d.ts`) | **Lulus** | Seluruh fungsi & enum (`selectionAsync`, `impactAsync`, `notificationAsync`, `ImpactFeedbackStyle`, `NotificationFeedbackType`) sesuai versi aktual dan tidak *deprecated*. |
| TypeScript Check (`npx tsc --noEmit`) | **Lulus** | Exit code `0`, nol error tipe. |
| Audit Kebersihan Kode (`git diff`) | **Lulus** | Bebas `any`, `as any`, `@ts-ignore`, dan `console.log` pada kode baru/diubah; tidak menyentuh file `LocationCard.tsx` / `useCurrentLocation.ts` milik Naufal. |
| Uji Getaran Haptic pada Perangkat Fisik (Expo Go Android/iOS) & Regresi Visual Modul 1–5 | **Belum Dijalankan di Sesi Terminal Ini** | Lingkungan terminal tidak memiliki perangkat fisik/motor getar. Wajib diuji langsung oleh Robi di perangkat Android/iOS (Expo Go) sebelum hasil uji perangkat dimasukkan ke laporan PDF Syahrial. |

---

## 9. Catatan untuk Tim (Syahrial & Naufal)
- **Untuk Syahrial (PDF Dokumentasi 5–10 Halaman):** Source code final bagian Robi berada di `utils/haptics.ts`, `app/family/index.tsx`, `app/family/add.tsx`, `app/admin/sos.tsx`, dan `package.json`. Dokumen ini bukan PDF final; silakan ambil potongan kode, tabel pemetaan API/enum, dan diagram alur dari source code aktual serta lampirkan hasil uji perangkat nyata setelah Robi melakukan uji Expo Go.
- **Untuk Naufal (`expo-location`):** Tidak ada file `expo-location` yang diubah; keduanya dapat berjalan berdampingan tanpa konflik merge.

---

## 10. Latihan Modifikasi Cepat (Persiapan Live Code 5 Menit)
1. **Mengubah Intensitas Getaran Tombol:**
   - Buka `utils/haptics.ts`, ubah `Haptics.ImpactFeedbackStyle.Light` menjadi `Haptics.ImpactFeedbackStyle.Medium` atau `Haptics.ImpactFeedbackStyle.Soft`.
2. **Menambahkan Haptic pada Tombol Lain (misal tombol Hapus atau Simpan di halaman Edit):**
   - Import `triggerWarningHaptic` / `triggerSuccessHaptic` dari `../../utils/haptics` lalu panggil di dalam event handler `onPress` yang sesuai.
3. **Menambahkan Pembeda Android Native Haptics (`performAndroidHapticsAsync`):**
   - Pada `utils/haptics.ts`, cek `Platform.OS === 'android'` untuk memanggil `Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm)` sambil tetap memakai `Haptics.notificationAsync(...)` pada iOS/Web.
