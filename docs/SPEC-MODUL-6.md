# CareFam — SPEC Modul 6: Push Notification

**Versi:** 6.0  
**Project:** CareFam, kelanjutan Modul 1–5  
**Acuan:** Pemrograman Mobile, Modul 6 – Push Notification, Versi 3.0, Agustus 2026.

## 1. Tujuan
Mengintegrasikan sistem pemberitahuan ke CareFam dengan `expo-notifications`: notifikasi lokal/terjadwal, pendaftaran ExponentPushToken, pengujian push jarak jauh melalui Expo Push Service, serta penerimaan dan perutean berdasarkan payload.

## 2. Materi wajib Modul 6
- Perbedaan notifikasi lokal (dipicu perangkat, dapat berjalan offline setelah dijadwalkan) dan push jarak jauh (dipicu server/cloud, memerlukan internet).
- `Notifications.setNotificationHandler` untuk tampilan notifikasi saat foreground.
- `scheduleNotificationAsync` untuk notifikasi instan/tertunda.
- Menyimpan ID jadwal dan membatalkan notifikasi tertentu melalui `cancelScheduledNotificationAsync`.
- `expo-device` untuk memeriksa perangkat fisik.
- Android Notification Channel melalui `setNotificationChannelAsync`.
- `getPermissionsAsync`, `requestPermissionsAsync`, dan `getExpoPushTokenAsync`.
- `projectId` dari konfigurasi Expo melalui `expo-constants`.
- Uji push melalui https://expo.dev/notifications.
- Konsep Firebase Cloud Messaging (FCM), APNs, `google-services.json`, dan kredensial service-account/EAS.
- Foreground, background, cold-start, listener notifikasi, payload, deep linking/routing, serta cleanup `.remove()`.

## 3. Kesinambungan project dan aturan kerja
1. Lanjutkan repository CareFam Modul 1–5; jangan membuat project baru.
2. Pertahankan fitur autentikasi, navigasi, pelaporan, peta, penyimpanan, dan fitur lama yang benar-benar ada.
3. Audit struktur, route, package, lockfile, Expo SDK, Expo Router, konfigurasi app, dan Git sebelum mengubah kode.
4. Baca SPEC Modul 1–5, dokumentasi Antigravity, dan handoff terkait.
5. Gunakan `npx expo install` untuk dependency Expo; jangan upgrade/downgrade SDK tanpa persetujuan.
6. Jangan menebak nama route/fungsi, menghapus fitur lama, atau commit/push/merge otomatis.
7. Setiap anggota memulai dengan audit dan rencana perubahan. Tunggu persetujuan `SETUJU` sebelum coding; kerjakan per checkpoint.

## 4. Dependency inti
- `expo-notifications`: penjadwalan, permission, token, handler, listener.
- `expo-device`: validasi perangkat fisik.
- `expo-constants`: membaca `projectId`.
- `expo-clipboard`: hanya jika diperlukan untuk tombol salin token dan belum tersedia.

Instalasi inti setelah audit dan persetujuan:
```bash
npx expo install expo-notifications expo-device expo-constants
```

## 5. Pembagian tugas

### Naufal — Pemberitahuan Lokal & Terjadwal (5%)
- Konfigurasikan `Notifications.setNotificationHandler` pada tingkat aplikasi yang tepat, satu kali saja.
- Buat notifikasi lokal instan dan tertunda yang relevan dengan CareFam (contoh: pengingat meninjau/tindak lanjut laporan, jika cocok dengan fitur aktual).
- Minta/periksa izin dengan alur yang benar.
- Gunakan `scheduleNotificationAsync`.
- Simpan notification ID yang dikembalikan.
- Sediakan pembatalan notifikasi tertentu dengan `cancelScheduledNotificationAsync`.
- Tangani loading, permission denied, error, dan status jadwal.
- Hindari jadwal duplikat dan jangan membatalkan semua notifikasi untuk menghapus satu jadwal.
- Buat `docs/handoff/modul6-naufal.md` berisi file, API, state, ID jadwal, permission, test, dan hasil aktual.

Alur:
```text
Pengguna memilih pengingat
 -> periksa/minta izin
 -> ditolak: tampilkan status
 -> diizinkan: scheduleNotificationAsync
 -> simpan notification ID
 -> pengguna membatalkan: cancelScheduledNotificationAsync(ID)
 -> sistem menampilkan notifikasi saat waktunya
```

### Robi — Pendaftaran Token Push (5%) dan Pengujian Push Jarak Jauh (10%)
- Implementasikan registrasi dengan `expo-notifications`, `expo-device`, dan `expo-constants`.
- Periksa `Device.isDevice`; hentikan dengan pesan yang jelas bila bukan perangkat fisik.
- Konfigurasikan Android channel melalui `setNotificationChannelAsync`.
- Periksa izin dengan `getPermissionsAsync`; minta melalui `requestPermissionsAsync` bila belum diberikan.
- Ambil `projectId` dari konfigurasi Expo aktual, jangan menebak.
- Ambil token menggunakan `getExpoPushTokenAsync`.
- Buat/selesaikan layar Push untuk status, token, loading/error, dan tombol salin jika sesuai.
- Uji pada perangkat fisik menggunakan https://expo.dev/notifications.
- Buat `docs/handoff/modul6-robi.md` berisi dependency, device check, channel, permission, projectId, alur token, status FCM, prosedur uji, dan hasil aktual. Samarkan token.

**Keamanan Firebase/FCM:**
- Ikuti Modul 6 halaman 10–12 tentang FCM HTTP v1, APNs, `google-services.json`, dan service-account credential.
- `google-services.json` adalah konfigurasi aplikasi Android.
- Service-account/Admin SDK JSON adalah kredensial sensitif untuk EAS/FCM; jangan masukkan ke source code, repository publik, aplikasi klien, screenshot, atau PDF.
- Jangan mengunggah/mengubah kredensial EAS tanpa persetujuan pemilik project.
- Jika konfigurasi belum tersedia, dokumentasikan prasyarat dan jangan mengklaim push sukses.

### Syahrial — Penerima Pemberitahuan & Perutean Dalam Aplikasi (10%)
- Tangani tiga kondisi: foreground, background, dan cold-start.
- Gunakan `addNotificationReceivedListener` untuk notifikasi masuk saat aplikasi aktif.
- Gunakan `addNotificationResponseReceivedListener` untuk interaksi/ketukan notifikasi.
- Gunakan `getLastNotificationResponseAsync` untuk respons yang meluncurkan aplikasi dari kondisi dihentikan.
- Baca dan validasi `response.notification.request.content.data`.
- Petakan tujuan melalui allowlist internal ke route CareFam yang benar-benar tersedia.
- Gunakan fallback aman ke halaman utama/halaman notifikasi jika payload tidak valid.
- Bersihkan setiap listener dengan `.remove()` pada cleanup `useEffect`.
- Hindari listener ganda, navigasi ganda, dan navigasi sebelum router siap.
- Buat `docs/handoff/modul6-syahrial.md` berisi payload, listener, cold-start, validasi, routing, cleanup, test, dan hasil aktual.

Contoh payload konseptual (route harus diverifikasi dahulu):
```json
{
  "type": "report_update",
  "screen": "report-detail",
  "reportId": "REPORT_ID"
}
```
Jangan langsung memakai string `screen` dari payload sebagai route bebas. Validasi `type`, `screen`, dan `reportId`; jangan sertakan token, koordinat rinci, atau data pribadi.

## 6. Koordinasi
1. Naufal menyelesaikan notifikasi lokal dan handoff.
2. Robi menyelesaikan registrasi token dan pengujian remote push.
3. Syahrial menyepakati kontrak payload dengan anggota lain, lalu mengimplementasikan listener dan routing.
4. Tim melakukan uji end-to-end dan regresi Modul 1–5.
5. Jangan mengedit file bersama secara paralel tanpa koordinasi.

## 7. Rubrik resmi Modul 6
| Kriteria | Bobot |
|---|---:|
| Codelab 1–3 | 20% |
| Pemberitahuan Lokal & Terjadwal | 5% |
| Pendaftaran Token Push | 5% |
| Pengujian Pemberitahuan Push Jarak Jauh | 10% |
| Penerima Pemberitahuan & Perutean Dalam Aplikasi | 10% |
| Jawab Pertanyaan | 20% |
| Menyelesaikan Tantangan (kode langsung) | 30% |
| **TOTAL** | **100%** |

Codelab 1–3 tetap wajib (20%); empat assignment anggota di atas mengisi empat kriteria tugas pekan demo dengan total 30%.

## 8. Matriks pengujian minimum
| Skenario | Hasil yang diharapkan |
|---|---|
| Notifikasi lokal instan | Muncul sesuai handler/platform |
| Notifikasi tertunda | Muncul setelah interval |
| Jadwal dibatalkan | Notifikasi ID tersebut tidak muncul |
| Permission ditolak | UI menyatakan izin ditolak |
| Registrasi pada perangkat fisik | Token diperoleh jika izin/konfigurasi siap |
| Emulator/simulator | Pesan perangkat fisik diperlukan |
| Expo Push Tool | Perangkat uji menerima push jika konfigurasi valid |
| Foreground | Received listener terpicu |
| Background dan diketuk | Response listener membaca payload dan routing |
| Cold-start | Last notification response diperiksa dan dirutekan |
| Payload invalid | Fallback aman, tidak crash |
| Unmount | Listener dibersihkan |
| Regresi Modul 1–5 | Fitur lama tetap berjalan |

## 9. Definition of Done
- [ ] Handler foreground dikonfigurasi.
- [ ] Notifikasi lokal instan/tertunda berjalan dan ID jadwal disimpan.
- [ ] Pembatalan spesifik berjalan.
- [ ] Device check, Android channel, permission, projectId, dan token ditangani.
- [ ] Push jarak jauh diuji melalui Expo Push Tool pada perangkat fisik yang sesuai.
- [ ] Listener foreground/response dan cold-start berjalan.
- [ ] Payload divalidasi, routing memiliki allowlist dan fallback.
- [ ] Listener dibersihkan dengan `.remove()`.
- [ ] Codelab 1–3 selesai.
- [ ] Fitur Modul 1–5 tidak rusak.
- [ ] Semua anggota siap menjawab pertanyaan dan melakukan modifikasi kode langsung.
- [ ] Hasil pengujian dilaporkan sesuai kenyataan.
