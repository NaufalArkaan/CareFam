// RUBRIK: Type & Array of Objects

// ===== Role & Akun =====
export type UserRole = 'user' | 'admin';

export interface DemoAccount {
  id: number;
  name: string;
  email: string;
  role: UserRole;
}

// ===== Konten Halaman Login =====
export interface LoginContent {
  id: number;
  role: UserRole;
  title: string;
  subtitle: string;
  buttonLabel: string;
  accentColor: string;   // hex, dipakai sebagai inline style tombol
  altLabel: string;      // teks tautan ke login role lain
  altRoute: string;      // path tautan tersebut
}

// ===== Kartu Layanan / Menu =====
export type FeatureStatus = 'active' | 'soon';

export interface FeatureItem {
  id: number;
  title: string;
  description: string;
  icon: string;          // emoji
  route: string;         // RENCANA rute modul berikutnya (belum dibuat)
  status: FeatureStatus; // Modul 1: semua 'soon'
}

// ===== Info & Statistik =====
export interface InfoItem {
  id: number;
  label: string;
  value: string;
  icon: string;
}

export interface AdminStat {
  id: number;
  label: string;
  value: number | string | null;
  icon: string;
  color: string;         // hex aksen, dipakai sebagai inline style
}

// ===== Anggota Keluarga (Modul 2 & 4) =====
export type FamilyMemberRole = 'owner' | 'member';

export interface FamilyMember {
  id: string;
  familyId?: string;
  /** ID akun CareFam yang tertaut & terverifikasi (null jika hanya profil biasa) */
  userId?: string | null;
  /** Role akses grup: 'owner' (pemilik grup) atau 'member' (anggota). Terpisah dari relationship. */
  memberRole?: FamilyMemberRole;
  name: string;
  birthDate: string;
  relationship: string;
  emergencyContact?: string;
  gender?: string;
  bloodType?: string;
  allergies?: string;
}

// ===== Cuaca & External API (Modul 3 - Robi) =====
export * from './weather';

// ===== Modul Administrator & Fasilitas Kesehatan =====
export * from './admin';

// ===== Modul Pengingat Kesehatan & Smart Daily Reminder =====
export * from './healthReminder';

