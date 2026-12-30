<div align="center">

<img src="assets/images/carefam-logo-card.png" alt="Logo CareFam" width="110" />

# CareFam

**Aplikasi Mobile Terpadu untuk Mengelola Kesehatan Seluruh Anggota Keluarga**

[![Expo SDK](https://img.shields.io/badge/Expo_SDK-58-000020?style=for-the-badge&logo=expo&logoColor=white)](https://expo.dev)
[![React Native](https://img.shields.io/badge/React_Native-0.88-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://reactnative.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Supabase](https://img.shields.io/badge/Supabase-Auth_%7C_PostgreSQL_%7C_Storage-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com)
[![Platform](https://img.shields.io/badge/Platform-Android_%7C_iOS_%7C_Web-2563EB?style=for-the-badge&logo=android&logoColor=white)](#panduan-instalasi)

</div>

---

## Tentang CareFam

**CareFam** adalah aplikasi manajemen kesehatan keluarga lintas platform yang dibangun dengan **Expo (React Native)**, **TypeScript**, dan **Supabase**. Aplikasi ini membantu keluarga mengorganisasi profil anggota keluarga, menyimpan arsip rekam medis beserta lampiran dokumen, mengatur pengingat jadwal kesehatan pribadi maupun bersama, mencari fasilitas kesehatan terdekat berbasis GPS, membaca artikel edukasi kesehatan, serta mengirimkan peringatan darurat **Emergency SOS** secara real-time ke anggota keluarga dalam satu grup.

Pengguna dan administrator mengakses aplikasi melalui **satu halaman login terpadu**, dengan pengalihan halaman otomatis berdasarkan **Role-Based Access Control (RBAC)** yang diverifikasi dari database.

---

## Fitur Utama

<table>
  <tr>
    <th align="left" width="50%">Layanan Pengguna (Keluarga)</th>
    <th align="left" width="50%">Layanan Administrator (RBAC)</th>
  </tr>
  <tr>
    <td valign="top">
      • <b>Autentikasi Terpadu &amp; Lupa Sandi</b> — Masuk, daftar akun, dan reset kata sandi melalui email terverifikasi dengan pengalihan otomatis berbasis peran<br />
      • <b>Dashboard Kesehatan &amp; Cuaca</b> — Ringkasan sapaan pengguna, cuaca lokal real-time (Open-Meteo + GPS), carousel artikel edukasi, dan pengingat hari ini<br />
      • <b>Manajemen &amp; Grup Keluarga</b> — Kelola profil anggota keluarga, status pemantauan aktif, serta sistem undangan grup keluarga antar-akun<br />
      • <b>Pengingat Kesehatan &amp; Kalender</b> — Jadwal minum obat/kontrol pribadi maupun keluarga dengan tampilan daftar, kalender bulanan, notifikasi lokal, dan push notification<br />
      • <b>Emergency SOS</b> — Aktivasi tahan tombol dengan getaran haptic, koordinat GPS, notifikasi darurat ke grup keluarga, dan mode simulasi rumah sakit<br />
      • <b>Pencarian Rumah Sakit</b> — Direktori fasilitas kesehatan dengan pencarian, filter kategori, dan pengurutan jarak berbasis GPS<br />
      • <b>Rekam Medis Digital</b> — Arsip pemeriksaan, hasil lab, dan resep obat dengan unggah dokumen/foto ke Supabase Storage<br />
      • <b>Edukasi, Pelaporan &amp; Profil</b> — Artikel kesehatan terkurasi, formulir laporan &amp; bantuan, serta pengaturan profil dan notifikasi
    </td>
    <td valign="top">
      • <b>Dashboard Statistik</b> — Ringkasan jumlah pengguna, anggota keluarga, fasilitas kesehatan aktif, dan laporan masuk<br />
      • <b>Manajemen Pengguna</b> — Pemantauan daftar akun dan status pengguna aplikasi<br />
      • <b>Manajemen Fasilitas Kesehatan</b> — Pengelolaan data rumah sakit, klinik, puskesmas, dan apotek<br />
      • <b>Manajemen Edukasi Kesehatan</b> — Publikasi dan pengelolaan artikel kesehatan beserta notifikasi edukasi<br />
      • <b>Pemantauan Layanan &amp; Laporan</b> — Penanganan laporan bantuan pengguna, pemantauan insiden SOS, serta pengaturan sistem secara terpusat<br />
      • <b>Proteksi Akses Berlapis</b> — Seluruh rute panel admin dilindungi autentikasi, pemeriksaan peran <code>public.profiles.role</code>, serta kebijakan Row Level Security (RLS)
    </td>
  </tr>
</table>

---

## Tangkapan Layar Aplikasi Pengguna

Seluruh tampilan berikut berasal dari implementasi aplikasi CareFam pada sisi pengguna:

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20login%20user.png" alt="Halaman Login CareFam" width="230" /><br />
      <b>Halaman Login</b><br />
      <sub>Satu halaman masuk &amp; daftar untuk pengguna dan admin dengan pengalihan otomatis berbasis RBAC serta fitur lupa kata sandi.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/dashboard%20user.jpeg" alt="Dashboard Pengguna CareFam" width="230" /><br />
      <b>Dashboard Pengguna</b><br />
      <sub>Ringkasan profil, lokasi &amp; cuaca, carousel edukasi kesehatan, pengingat hari ini, dan pintasan layanan keluarga.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20keluarga%20user.jpeg" alt="Manajemen Keluarga CareFam" width="230" /><br />
      <b>Manajemen Keluarga</b><br />
      <sub>Daftar anggota terhubung dalam grup keluarga, pencarian anggota, dan pengaturan profil yang sedang dipantau.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20pengingat%20user.jpeg" alt="Pengingat Kesehatan CareFam" width="230" /><br />
      <b>Pengingat Kesehatan</b><br />
      <sub>Pengelolaan jadwal kesehatan pribadi dan keluarga dilengkapi filter status, kalender, dan notifikasi otomatis.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20emergency%20sos%20user.jpeg" alt="Emergency SOS CareFam" width="230" /><br />
      <b>Emergency SOS</b><br />
      <sub>Tombol darurat tahan 3 detik dengan umpan balik haptic, koordinat GPS, notifikasi grup keluarga, dan simulasi rumah sakit.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20pencarian%20rumah%20sakit%20user.jpeg" alt="Pencarian Rumah Sakit CareFam" width="230" /><br />
      <b>Pencarian Rumah Sakit</b><br />
      <sub>Direktori rumah sakit, klinik, puskesmas, dan apotek dengan pencarian teks, filter kategori, dan pengurutan jarak GPS.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20edukasi%20kesehatan%20user.jpeg" alt="Edukasi Kesehatan CareFam" width="230" /><br />
      <b>Edukasi Kesehatan</b><br />
      <sub>Katalog artikel kesehatan keluarga dengan pencarian topik, filter kategori nutrisi, kesehatan anak, dan lansia.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20rekam%20medis%20user.jpeg" alt="Rekam Medis CareFam" width="230" /><br />
      <b>Rekam Medis</b><br />
      <sub>Arsip hasil lab, resep obat, dan riwayat pemeriksaan per anggota keluarga beserta lampiran dokumen medis.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20pelaporan%20user.jpeg" alt="Pelaporan dan Bantuan CareFam" width="230" /><br />
      <b>Pelaporan dan Bantuan</b><br />
      <sub>Formulir pengiriman kendala layanan atau kesalahan data beserta pelacakan riwayat tanggapan dari administrator.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="presentasi/fitur-user/halaman%20profil%20user.jpeg" alt="Profil Pengguna CareFam" width="230" /><br />
      <b>Profil Pengguna</b><br />
      <sub>Informasi akun terproteksi, jumlah anggota keluarga terhubung, serta pintasan pengaturan profil dan notifikasi.</sub>
    </td>
  </tr>
</table>

---

## Dashboard Administrator

<details>
<summary><b>Lihat Tampilan Panel Admin (RBAC)</b></summary>
<br />
<div align="center">
  <img src="presentasi/fitur-admin/dashboard%20admin.jpeg" alt="Dashboard Admin CareFam" width="240" />
  <br /><br />
  <strong>Dashboard Admin</strong>
  <p>Dashboard administratif untuk memantau statistik aplikasi dan mengelola layanan kesehatan keluarga dengan pembatasan akses berbasis peran (RBAC).</p>
</div>
</details>

---

## Technology Stack

| Kategori | Teknologi |
|---|---|
| **Framework & Runtime** | Expo SDK 58, React Native 0.88, React 19, TypeScript 6 |
| **Navigasi & UI** | Expo Router (file-based routing), `@expo/vector-icons`, `expo-linear-gradient`, `react-native-reanimated`, `react-native-safe-area-context` |
| **Backend & Database** | Supabase (Authentication, PostgreSQL dengan Row Level Security, Storage, Realtime, Edge Functions) |
| **Penyimpanan Aman** | `expo-secure-store` (native) & fallback storage aman pada Web |
| **Notifikasi & Push** | `expo-notifications`, `expo-device`, Expo Push Service & Firebase Cloud Messaging (FCM V1) |
| **Akses Perangkat** | `expo-location` (GPS & geocoding), `expo-haptics`, `expo-document-picker`, `expo-image-picker`, `expo-linking` |
| **Integrasi API Eksternal** | Open-Meteo API (informasi cuaca berdasarkan koordinat lokasi) |
| **Build & Distribusi** | EAS Build (Android Preview/Production) & EAS Update (OTA) |

---

## Arsitektur & Alur Sistem

```mermaid
flowchart LR
    U[Pengguna &amp; Admin<br/>Single Login] --> G[Expo Router &amp;<br/>Auth / RBAC Guard]
    G -->|Role: user| US[Layanan Keluarga<br/>Dashboard · Family · Reminder · SOS · RS · Rekam Medis]
    G -->|Role: admin| AD[Panel Admin Terproteksi<br/>Dashboard &amp; Modul Manajemen]
    G --> SB[(Supabase Cloud<br/>Auth · PostgreSQL RLS · Storage · Edge Functions)]
    G --> SS[Expo SecureStore<br/>Penyimpanan Token Sesi]
    US --> API[Open-Meteo API<br/>Data Cuaca Lokal]
    US --> DEV[Native Device Access<br/>GPS · Haptics · Document &amp; Image Picker]
    SB --> PUSH[Expo Notifications &amp; FCM V1<br/>Notifikasi Lokal &amp; Remote Push]
```

### Struktur Direktori Utama

```text
CareFam/
├── app/            # Rute aplikasi Expo Router (auth, user, dan admin/_layout.tsx)
├── assets/         # Ikon aplikasi, splash screen, notification icon, dan ilustrasi
├── components/     # Komponen UI reusable (form login, dashboard, navigasi, modal)
├── constants/      # Konfigurasi tema, warna, tipografi, dan konstanta UI
├── context/        # Global AuthContext (session, role dari profiles, password recovery)
├── hooks/          # Custom hooks (lokasi GPS dan state terpadu)
├── lib/            # Inisialisasi tunggal Supabase client + SecureStore adapter
├── services/       # Layer layanan (auth, family, medical records, SOS, reminder, push, cuaca)
├── styles/         # StyleSheet modular per halaman
├── types/          # Definisi tipe dan interface TypeScript
└── utils/          # Helper validasi, routing berbasis peran, haptics, dan recovery URL
```

---

## Keamanan & Autentikasi

- **Single Login & Pengalihan RBAC:** Seluruh pengguna masuk melalui satu halaman `/login`. Peran akun (`user` atau `admin`) dibaca secara otoritatif dari tabel `public.profiles` di database—bukan dari hardcode email ataupun metadata klien—lalu diarahkan otomatis ke `/dashboard` atau `/admin/dashboard`.
- **Proteksi Rute Admin Berlapis:** Rute `/admin/*` dilindungi di root layout (`app/_layout.tsx`) dan directory guard khusus (`app/admin/_layout.tsx`), serta tetap ditegakkan di sisi server melalui kebijakan **PostgreSQL Row Level Security (RLS)** dan database trigger proteksi kolom `role`.
- **Penyimpanan Token Sesi Aman:** Token sesi Supabase disimpan menggunakan `expo-secure-store` pada perangkat Android/iOS dengan pemulihan sesi otomatis (*persistent session*).
- **Reset Kata Sandi Terverifikasi:** Alur **Lupa Sandi** memanfaatkan `supabase.auth.resetPasswordForEmail()` dengan pesan konfirmasi netral (mencegah enumerasi email terdaftar) dan memperbarui kata sandi melalui sesi recovery resmi (`supabase.auth.updateUser()`), lalu mengakhiri sesi recovery agar pengguna masuk ulang dengan kata sandi baru.
- **Perlindungan Privasi & Kredensial:** File `.env`, kredensial Firebase (`google-services.json`, service account), keystore signing, maupun script SQL internal dikecualikan melalui `.gitignore` dan tidak disertakan dalam repository publik.

---

## Panduan Instalasi

### Prasyarat
- Node.js (disarankan versi LTS 20+)
- npm
- Akun & proyek [Supabase](https://supabase.com) yang telah dikonfigurasi (Authentication, PostgreSQL tables + RLS, dan Storage)
- Expo Go (untuk pengujian cepat fitur dasar) atau EAS Development/Preview Build (untuk pengujian penuh Remote Push Notification)

### 1. Clone Repository & Instal Dependensi
```bash
git clone <url-repository-carefam>
cd CareFam
npm install
```

### 2. Konfigurasi Environment Variable
Salin berkas `.env.example` menjadi `.env`, lalu isi kredensial publik proyek Supabase Anda:

```env
EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<supabase-anon-key>
```

> **Catatan Keamanan:** Hanya gunakan `anon` public key pada aplikasi klien. Jangan pernah memasukkan `service_role` key, database connection string, atau private key ke dalam file `.env` frontend maupun repository Git.

### 3. Jalankan Aplikasi (Mode Pengembangan)
```bash
npx expo start -c
```

### 4. Build APK Android (Opsional — EAS Build)
```bash
eas build -p android --profile preview
```

---

## Tim Pengembang

| Anggota | Peran & Kontribusi Utama |
|---|---|
| **Naufal** | Autentikasi & UI Login, Supabase Auth + SecureStore, Root Navigation Layout, integrasi GPS (`expo-location`), Weather Card, serta Notifikasi Lokal & Terjadwal |
| **Robi** | Panel Dashboard Admin, Manajemen & Grup Keluarga, integrasi Weather API & Interface, Global `AuthContext`, Emergency SOS & `expo-haptics`, Remote Push Notification (FCM V1), serta EAS Build & Update |
| **Syahrial** | Dashboard Pengguna, State & Manajemen Profil Keluarga, implementasi Promise Weather API, Route Protection Guards (RBAC), Notification Listener & In-App Routing, serta dokumentasi sistem |

---

<div align="center">
  <sub>CareFam adalah aplikasi pendamping manajemen informasi kesehatan keluarga dan bukan pengganti diagnosis maupun penanganan tenaga medis profesional.</sub>
</div>
