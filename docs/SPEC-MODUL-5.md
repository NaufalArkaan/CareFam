# CareFam — SPEC Modul 5: Native Device Access

**Versi:** 5.0 | **Acuan:** Pemrograman Mobile Modul 5 – Device Access, Versi 3.0, Agustus 2026.

## 1. Tujuan
Melanjutkan aplikasi CareFam dari Modul 1–4 dengan mengintegrasikan Native Device Access menggunakan Expo dan TypeScript. Fokus materi: `expo-location`, `expo-document-picker`, `expo-camera`, serta satu library Expo Device Access tambahan.

## 2. Kesinambungan project
- Lanjutkan repository CareFam yang sama; jangan membuat project baru.
- Pertahankan Supabase Auth, AuthContext, route guards, navigasi, fitur cuaca, dan fitur modul sebelumnya.
- Baca SPEC Modul 1–4, dokumentasi Antigravity, dan handoff sebelum mengubah kode.
- Audit struktur folder, versi Expo SDK, package manager, dan status Git.
- Jangan menebak nama route, upgrade/downgrade SDK, menghapus halaman, atau commit/push/merge otomatis.
- Gunakan TypeScript/TSX.

## 3. Strategi fitur

### A. Naufal — `expo-location` (10%)
Fitur berbagi lokasi secara manual pada area User CareFam:
- Tombol **Ambil Lokasi Saya**.
- Meminta foreground permission saat tombol ditekan.
- Mengambil lokasi saat ini.
- Menampilkan latitude, longitude, dan accuracy.
- Menangani loading, izin ditolak, error, dan retry.
- Pengguna dapat mengambil ulang lokasi.
- Tidak ada background tracking, pengambilan lokasi otomatis, atau pengiriman koordinat ke server untuk tugas ini.

Alur:
```text
Tekan Ambil Lokasi -> Minta foreground permission
 -> ditolak: tampilkan pesan
 -> diberikan: ambil posisi -> simpan ke state -> tampilkan koordinat
```

### B. Robi — `expo-haptics` (10%)
Library tambahan di luar location, camera, dan document-picker.
- Tambahkan haptic feedback pada tombol aksi penting CareFam yang memang sudah ada, misalnya SOS/darurat.
- Gunakan API yang sesuai versi package, seperti `impactAsync`, `notificationAsync`, atau `selectionAsync` jika tersedia.
- Feedback haptic harus relevan, tidak berlebihan, dan hanya pelengkap indikator visual.
- Jangan mengubah fungsi bisnis tombol atau mengirim alert palsu.
- Jika tidak ada tombol SOS, pilih aksi penting non-destruktif yang tersedia. Jika tidak ada, usulkan tombol demo yang jelas diberi label dan tunggu persetujuan.
- Tangani kegagalan haptic agar aplikasi tidak crash.

### C. Codelab 1–3
Ketiganya tetap bagian penilaian 20%, bukan digantikan oleh fitur assignment:
- Codelab 1: mengambil lokasi dan menampilkan hasil dengan conditional rendering.
- Codelab 2: memilih dokumen, menangani cancel/success, dan menampilkan nama, ukuran, MIME type, serta URI jika tersedia.
- Codelab 3: permission kamera, menampilkan CameraView, dan tombol pergantian kamera depan/belakang.

Integrasikan ke CareFam tanpa merusak fitur lama. Verifikasi setiap Codelab secara terpisah.

## 4. UX dan permission
- Ikuti desain CareFam yang sudah ada.
- Minta permission hanya ketika pengguna memulai fitur terkait.
- Tampilkan status izin, loading, error, dan opsi coba lagi.
- Jangan meminta background location.
- Jangan menyimpan/membagikan lokasi tanpa kebutuhan dan persetujuan.
- Haptic bukan satu-satunya feedback.

## 5. Pembagian tugas

### Naufal — Expo Location
Audit/pasang `expo-location` dengan `npx expo install` bila belum tersedia; implementasikan foreground permission, pengambilan lokasi, state bertipe resmi, UI latitude/longitude/accuracy, loading/error/retry, pengujian, dan handoff `docs/handoff/modul5-naufal.md`.

### Robi — Expo Haptics
Audit/pasang `expo-haptics`; integrasikan feedback ke aksi penting yang benar-benar ada; gunakan API sesuai versi aktual; pertahankan fungsi tombol dan feedback visual; uji pada perangkat; buat `docs/handoff/modul5-robi.md`.

### Syahrial — PDF Dokumentasi
Setelah kode final Naufal dan Robi tersedia, buat PDF 5–10 halaman berdasarkan source code aktual. Dokumentasikan alur, permission, state, API, error handling, diagram, potongan kode, dan pengujian. Jangan mengarang hasil atau screenshot.

## 6. Urutan koordinasi
1. Naufal implementasi Location dan handoff.
2. Robi implementasi Haptics dan handoff.
3. Tim memastikan Codelab 1–3 selesai.
4. Syahrial membuat PDF setelah memeriksa source code final.
5. Tim melakukan regresi Modul 1–5 dan menyiapkan demo individual.

Setiap anggota memulai dengan audit dan rencana perubahan, lalu menunggu persetujuan `SETUJU`. Kerjakan per checkpoint; jangan mengedit file anggota lain tanpa koordinasi.

## 7. Checklist verifikasi

### Library modul — 10%
- [ ] `expo-location` terpasang sesuai SDK.
- [ ] Foreground permission diminta saat tombol ditekan.
- [ ] Izin ditolak ditangani.
- [ ] Lokasi berhasil diambil dan latitude/longitude/accuracy ditampilkan.
- [ ] Loading, error, dan retry tersedia.

### Library tambahan — 10%
- [ ] `expo-haptics` terpasang sesuai SDK.
- [ ] Haptic terhubung ke aksi penting.
- [ ] API/enum sesuai versi package.
- [ ] Fungsi tombol tetap sama.
- [ ] Feedback visual tetap tersedia.
- [ ] Tidak crash jika haptic gagal/tidak tersedia.

### Codelab 1–3 — 20%
- [ ] Location/GPS selesai.
- [ ] Document Picker selesai, termasuk cancel/success.
- [ ] Camera selesai, termasuk pergantian kamera depan/belakang.
- [ ] Permission dan conditional rendering benar.
- [ ] Fitur Modul 1–4 tidak rusak.

### PDF — 10%
- [ ] PDF 5–10 halaman.
- [ ] Alur logika dan diagram jelas.
- [ ] Potongan kode dan nama file sesuai source aktual.
- [ ] Permission/error handling dijelaskan.
- [ ] Hasil pengujian benar-benar dilakukan.

## 8. Rubrik Modul 5

| Kriteria | Bobot |
|---|---:|
| Codelab 1–3 | 20% |
| Minimal satu library Device Access yang dibahas dalam modul (`expo-location`) | 10% |
| Minimal satu library Device Access tambahan (`expo-haptics`) | 10% |
| PDF dokumentasi alur logika 5–10 halaman | 10% |
| Menjawab pertanyaan | 20% |
| Modifikasi kode langsung | 30% |
| **TOTAL** | **100%** |

## 9. Definition of Done
- [ ] CareFam Modul 1–4 tetap berjalan.
- [ ] `expo-location` dan `expo-haptics` terintegrasi.
- [ ] Codelab 1–3 selesai.
- [ ] Permission, loading, cancel, dan error ditangani.
- [ ] PDF 5–10 halaman selesai dan dapat dibuka.
- [ ] TypeScript check dan uji perangkat dilaporkan jujur.
- [ ] Setiap anggota memahami kontribusinya.
