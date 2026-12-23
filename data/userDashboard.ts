import { FeatureItem, InfoItem } from '../types';

// Daftar 6 layanan utama keluarga pada beranda CareFam
// (Menu Push Notification dipindahkan ke Pengaturan Notifikasi)
export const USER_FEATURES: FeatureItem[] = [
  {
    id: 1,
    title: 'Keluarga',
    description: 'Kelola profil keluarga',
    icon: 'people-outline',
    route: '/family',
    status: 'active',
  },
  {
    id: 2,
    title: 'Rekam Medis',
    description: 'Riwayat diagnosis dan dokumen',
    icon: 'document-text-outline',
    route: '/medical-records',
    status: 'active',
  },
  {
    id: 3,
    title: 'Rumah Sakit',
    description: 'Pencarian rumah sakit',
    icon: 'business-outline',
    route: '/hospital-finder',
    status: 'active',
  },
  {
    id: 4,
    title: 'Emergency SOS',
    description: 'Bantuan darurat keluarga',
    icon: 'alert-circle-outline',
    route: '/emergency-sos',
    status: 'active',
  },
  {
    id: 5,
    title: 'Pengingat',
    description: 'Jadwal pengingat kesehatan',
    icon: 'notifications-outline',
    route: '/health-reminder',
    status: 'active',
  },
  {
    id: 6,
    title: 'Edukasi',
    description: 'Artikel kesehatan keluarga',
    icon: 'book-outline',
    route: '/education',
    status: 'active',
  },
];

export const PROFILE_INFO: InfoItem[] = [
  {
    id: 1,
    label: 'Email',
    value: 'user@carefam.test',
    icon: 'mail-outline',
  },
  {
    id: 2,
    label: 'Anggota keluarga',
    value: '0 orang',
    icon: 'people-outline',
  },
  {
    id: 3,
    label: 'Status akun',
    value: 'Aktif',
    icon: 'shield-checkmark-outline',
  },
];
