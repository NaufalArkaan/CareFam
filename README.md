<div align="center">

<img src="assets/images/carefam-logo-card.png" alt="CareFam Logo" width="110" />

# CareFam

**Satu aplikasi mobile untuk mengelola kesehatan seluruh anggota keluarga.**

[![Expo SDK](https://img.shields.io/badge/Expo_SDK-58-000020?style=for-the-badge&logo=expo&logoColor=white)](https://expo.dev)
[![React Native](https://img.shields.io/badge/React_Native-0.88-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://reactnative.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Supabase](https://img.shields.io/badge/Supabase-Auth_%26_DB-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com)
[![Platform](https://img.shields.io/badge/Platform-Android_%7C_iOS-3DDC84?style=for-the-badge&logo=android&logoColor=white)](#build-apk-android)

*Proyek Ujian Akhir Praktikum (UAP) Pemrograman Mobile — Universitas Muhammadiyah Malang*

</div>

---

## 📱 Tangkapan Layar Aplikasi

> Letakkan file screenshot terbaru di folder `docs/screenshots/` dengan nama file di bawah agar galeri tampil otomatis di GitHub.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/01-login.png" alt="Halaman Login" width="220" /><br />
      <b>Masuk &amp; Daftar</b><br />
      <sub>Supabase Auth + SecureStore</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/02-dashboard.png" alt="Dashboard User" width="220" /><br />
      <b>Dashboard Keluarga</b><br />
      <sub>Cuaca, GPS &amp; Layanan Utama</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/03-family.png" alt="Keluarga Saya" width="220" /><br />
      <b>Manajemen Keluarga</b><br />
      <sub>Profil &amp; Pemantauan Anggota</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/04-medical-records.png" alt="Rekam Medis" width="220" /><br />
      <b>Rekam Medis</b><br />
      <sub>Riwayat &amp; Lampiran Dokumen</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/05-emergency-sos.png" alt="Emergency SOS" width="220" /><br />
      <b>Emergency SOS</b><br />
      <sub>GPS + Haptics Feedback</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/06-health-reminder.png" alt="Pengingat & Admin" width="220" /><br />
      <b>Pengingat &amp; Notifikasi</b><br />
      <sub>Notifikasi Lokal &amp; Terjadwal</sub>
    </td>
  </tr>
</table>

<details>
<summary><b>🛡️ Lihat Tampilan Panel Admin (RBAC)</b></summary>
<br />
<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/07-admin-dashboard.png" alt="Panel Admin" width="220" /><br />
      <b>Dashboard Admin</b><br />
      <sub>Statistik &amp; 7 Modul Manajemen</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/08-push-notifications.png" alt="Push Notification" width="220" /><br />
      <b>Push Notification</b><br />
      <sub>Expo Push Token &amp; FCM</sub>
    </td>
  </tr>
</table>
</details>

---

## ✨ Fitur Utama

<table>
  <tr>
    <th align="left" width="50%">👤 Area Pengguna (User)</th>
    <th align="left" width="50%">🛡️ Area Administrator (RBAC)</th>
  </tr>
  <tr>
    <td valign="top">
      • <b>Keluarga Saya</b> — Tambah, ubah, hapus &amp; pantau profil anggota<br />
      • <b>Rekam Medis</b> — Arsip diagnosis, filter &amp; unggah dokumen<br />
      • <b>Rumah Sakit</b> — Pencarian &amp; detail fasilitas kesehatan<br />
      • <b>Emergency SOS</b> — Simulasi darurat dengan GPS &amp; getar haptic<br />
      • <b>Pengingat Kesehatan</b> — Notifikasi lokal instan, tunda &amp; harian<br />
      • <b>Edukasi &amp; Cuaca</b> — Artikel kesehatan &amp; cuaca real-time Malang
    </td>
    <td valign="top">
      • <b>User Management</b> — Kelola daftar &amp; status akun pengguna<br />
      • <b>Hospital Management</b> — Kelola data rumah sakit &amp; klinik<br />
      • <b>Health Education</b> — Kelola publikasi artikel kesehatan<br />
      • <b>Medical Records</b> — Pantau arsip &amp; hasil diagnosis<br />
      • <b>Report Management</b> — Tangani laporan &amp; keluhan pengguna<br />
      • <b>SOS Monitoring &amp; Settings</b> — Pantau simulasi SOS &amp; sistem
    </td>
  </tr>
</table>

---

## 🏗️ Arsitektur Sistem

```mermaid
flowchart LR
    U[User / Admin] --> G[Expo Router & Auth Guard]
    G --> S[(Supabase Cloud\nAuth + PostgreSQL)]
    G --> SS[Expo SecureStore\nToken Sesi]
    G --> W[Open-Meteo API\nCuaca Malang]
    G --> D[Device Access\nGPS · Haptics · Picker]
    G --> N[Expo Notifications\nLokal · FCM · Routing]
```

---

## 📚 Peta Implementasi Modul 1–6

| Modul | Fokus Materi | Implementasi di CareFam |
|:---:|---|---|
| **1** | Basic Syntax & UI | Custom function, loop, TypeScript interface/array, inline & external styles |
| **2** | State, Hooks & Navigation | `useState`, `useEffect`, Expo Router (`push`, `back`, `replace`), `_layout.tsx` |
| **3** | Async & External API | `fetch()`, `async/await`, Promise (`.then`, `resolve`, `reject`) ke Open-Meteo |
| **4** | Storage & Auth (RBAC) | Supabase Auth + PostgreSQL, `expo-secure-store`, `AuthContext`, Route Guard |
| **5** | Native Device Access | `expo-location`, `expo-haptics`, `expo-document-picker`, `expo-image-picker` |
| **6** | Push Notifications | `expo-notifications` (lokal, terjadwal, FCM push token, listener & deep routing) |

---

## 🚀 Cara Menjalankan

### 1. Instalasi & Konfigurasi
```bash
git clone <url-repository-carefam>
cd CareFam
npm install
```

Buat file `.env` dari `.env.example`:
```env
EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
```

### 2. Jalankan Aplikasi
```bash
npx expo start -c
```

### 3. Build APK Android (EAS Build)
```bash
eas build -p android --profile preview
```

---

## 📂 Struktur Singkat & Dokumentasi

```text
CareFam/
├── app/          # Layar & file-based routing (User & Admin)
├── components/   # Komponen UI reusable (Header, Cards, Forms)
├── context/      # Global AuthContext & session subscription
├── hooks/        # Custom hooks (useCurrentLocation)
├── lib/          # Singleton Supabase client + SecureStore adapter
├── services/     # API cuaca, Supabase CRUD, notifikasi & routing
├── styles/       # StyleSheet terpisah per halaman
└── docs/         # Spesifikasi, ERD, handoff & PDF Modul 5
```

- 📄 [Dokumentasi Alur Logika Modul 5 (PDF)](docs/Modul-5-Dokumentasi-Alur-Logika-CareFam.pdf)
- 🗄️ [Spesifikasi Database & ERD CareFam](docs/SPEC-DATABASE-ERD-FINAL.md)

---

## 👥 Tim Pengembang

| Anggota | Kontribusi Utama |
|---|---|
| **Naufal** | Fondasi UI & Login, Root Stack Layout, Async Weather Card, Supabase Auth & SecureStore, Expo Location (GPS), Notifikasi Lokal & Terjadwal |
| **Robi** | Dashboard Admin, Navigasi Family, Weather API & Interface, Global AuthContext, Expo Haptics, Push Token & EAS Build |
| **Syahrial** | Dashboard User, State Family, Weather Promise (`.then`), Route Protection Guards (RBAC), Dokumentasi PDF Modul 5, Notification Listener & In-App Routing |

---

<div align="center">
  <sub>CareFam adalah aplikasi pendamping informasi kesehatan keluarga dan bukan pengganti saran tenaga medis profesional.</sub>
</div>
