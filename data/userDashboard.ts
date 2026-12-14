import { FeatureItem, InfoItem } from '../types';

// RUBRIK: Type & Array of Objects
export const USER_FEATURES: FeatureItem[] = [
  {
    id: 1,
    title: 'Family Management',
    description: 'Kelola profil keluarga',
    icon: '👨‍👩‍👧',
    route: '/family',
    status: 'active',
  },
  {
    id: 2,
    title: 'Medical Records',
    description: 'Riwayat diagnosis dan dokumen',
    icon: '📋',
    route: '/medical-records',
    status: 'active',
  },
  {
    id: 3,
    title: 'Hospital Finder',
    description: 'Pencarian rumah sakit',
    icon: '🏥',
    route: '/hospital-finder',
    status: 'active',
  },
  {
    id: 4,
    title: 'Emergency SOS',
    description: 'Simulasi bantuan darurat keluarga',
    icon: '🚨',
    route: '/emergency-sos',
    status: 'active',
  },
  {
    id: 5,
    title: 'Health Reminder & Monitoring',
    description: 'Pengingat dan pencatatan kesehatan seluruh anggota keluarga',
    icon: '⏰',
    route: '/health-reminder',
    status: 'active',
  },
  {
    id: 6,
    title: 'Edukasi Kesehatan',
    description: 'Artikel dan berita kesehatan keluarga terpercaya',
    icon: '📚',
    route: '/education',
    status: 'active',
  },
  {
    id: 7,
    title: 'Push Notification',
    description: 'Pendaftaran token push & uji notifikasi jarak jauh',
    icon: '🔔',
    route: '/push-notifications',
    status: 'active',
  },
];

// RUBRIK: Type & Array of Objects
export const PROFILE_INFO: InfoItem[] = [
  {
    id: 1,
    label: 'Email',
    value: 'user@carefam.test',
    icon: '📧',
  },
  {
    id: 2,
    label: 'Anggota keluarga',
    value: '3 orang',
    icon: '👥',
  },
  {
    id: 3,
    label: 'Status akun',
    value: 'Aktif',
    icon: '✅',
  },
];
