import type { Ionicons } from '@expo/vector-icons';

export type HealthReminderCategory =
  | 'medication'
  | 'vitamin'
  | 'routine_check'
  | 'doctor_visit'
  | 'immunization'
  | 'other';

export type HealthReminderFrequency = 'once' | 'daily' | 'weekly';

export type HealthReminderStatus = 'upcoming' | 'completed' | 'missed';

export type HealthReminderFilter = 'all' | HealthReminderStatus;

export type HealthReminderScope = 'personal' | 'family';

export type HealthReminderRecipientMode = 'self' | 'selected' | 'all';

export type HealthReminderAudienceFilter =
  | 'all'
  | 'personal'
  | 'family'
  | 'assigned_to_me';

export type ReminderNotificationOffsetKey =
  | 'at_time'
  | 'before_15m'
  | 'before_30m'
  | 'before_1h'
  | 'h_minus_1'
  | 'h_minus_2'
  | 'h_minus_7'
  | 'custom';

export const DEFAULT_NOTIFICATION_OFFSETS: readonly ReminderNotificationOffsetKey[] =
  ['at_time'];

export const DEFAULT_DAY_BEFORE_HOUR = 19;
export const DEFAULT_DAY_BEFORE_MINUTE = 0;

export interface ReminderOffsetMeta {
  key: ReminderNotificationOffsetKey;
  label: string;
  shortLabel: string;
  isDayBased: boolean;
  minutesBefore?: number;
  daysBefore?: number;
}

export const REMINDER_OFFSET_OPTIONS: readonly ReminderOffsetMeta[] = [
  {
    key: 'at_time',
    label: 'Tepat waktu',
    shortLabel: 'Tepat waktu',
    isDayBased: false,
    minutesBefore: 0,
  },
  {
    key: 'before_15m',
    label: '15 menit sebelum',
    shortLabel: '15 mnt',
    isDayBased: false,
    minutesBefore: 15,
  },
  {
    key: 'before_30m',
    label: '30 menit sebelum',
    shortLabel: '30 mnt',
    isDayBased: false,
    minutesBefore: 30,
  },
  {
    key: 'before_1h',
    label: '1 jam sebelum',
    shortLabel: '1 jam',
    isDayBased: false,
    minutesBefore: 60,
  },
  {
    key: 'h_minus_1',
    label: 'H-1 (1 hari sebelum)',
    shortLabel: 'H-1',
    isDayBased: true,
    daysBefore: 1,
  },
  {
    key: 'h_minus_2',
    label: 'H-2 (2 hari sebelum)',
    shortLabel: 'H-2',
    isDayBased: true,
    daysBefore: 2,
  },
  {
    key: 'h_minus_7',
    label: 'H-7 (7 hari sebelum)',
    shortLabel: 'H-7',
    isDayBased: true,
    daysBefore: 7,
  },
  {
    key: 'custom',
    label: 'Waktu khusus',
    shortLabel: 'Khusus',
    isDayBased: false,
  },
];

export function isDayBasedOffset(key: ReminderNotificationOffsetKey): boolean {
  return key === 'h_minus_1' || key === 'h_minus_2' || key === 'h_minus_7';
}

export function formatOffsetLabel(
  key: ReminderNotificationOffsetKey,
  options?: {
    dayBeforeHour?: number;
    dayBeforeMinute?: number;
    customOffsetMinutes?: number | null;
  }
): string {
  const hh = (options?.dayBeforeHour ?? DEFAULT_DAY_BEFORE_HOUR)
    .toString()
    .padStart(2, '0');
  const mm = (options?.dayBeforeMinute ?? DEFAULT_DAY_BEFORE_MINUTE)
    .toString()
    .padStart(2, '0');

  if (key === 'h_minus_1') return `H-1 (${hh}:${mm})`;
  if (key === 'h_minus_2') return `H-2 (${hh}:${mm})`;
  if (key === 'h_minus_7') return `H-7 (${hh}:${mm})`;
  if (key === 'custom') {
    const mins = options?.customOffsetMinutes;
    if (typeof mins === 'number' && mins > 0) {
      if (mins >= 60 && mins % 60 === 0) {
        return `${mins / 60} jam sebelum`;
      }
      return `${mins} menit sebelum`;
    }
    return 'Waktu khusus';
  }

  return (
    REMINDER_OFFSET_OPTIONS.find((item) => item.key === key)?.label ??
    'Tepat waktu'
  );
}

export interface HealthReminderRecipient {
  recipientUserId: string;
  recipientMemberId: string | null;
  recipientName?: string;
}

export interface HealthReminderCompletion {
  userId: string;
  occurrenceDate: string;
  isCompleted: boolean;
  completedAt: string | null;
}

export interface HealthReminderItem {
  id: string;
  /** ID akun pembuat pengingat */
  userId: string;
  /** ID akun pengguna yang sedang melihat data ini (untuk evaluasi status selesai per penerima) */
  viewerUserId?: string;
  /** Cakupan: 'personal' (lokal) atau 'family' (remote push terjadwal) */
  scope: HealthReminderScope;
  /** Mode penerima: 'self' (pribadi), 'selected' (anggota tertentu), atau 'all' (seluruh keluarga) */
  recipientMode: HealthReminderRecipientMode;
  /** ID grup keluarga saat scope === 'family' */
  familyId: string | null;
  /** ID anggota keluarga subjek pengingat (terpisah dari penerima notifikasi) */
  familyMemberId: string | null;
  /** Nama subjek pengingat (snapshot atau hasil join family_members) */
  familyMemberName: string;
  /** Nama pembuat pengingat */
  creatorName: string | null;
  /** IANA timezone pembuat (mis. Asia/Jakarta) */
  timezone: string;
  /** Versi jadwal untuk invalidasi job lama */
  scheduleVersion: number;
  /** Daftar penerima eksplisit saat recipientMode === 'selected' */
  recipients: HealthReminderRecipient[];
  /** Catatan penyelesaian per penerima & occurrence */
  completions: HealthReminderCompletion[];
  /** Hak akses & relasi terhadap akun aktif */
  isCreatedByMe: boolean;
  isAssignedToMe: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canComplete: boolean;
  title: string;
  category: HealthReminderCategory;
  /** Format lokal YYYY-MM-DD */
  date: string;
  /** Format lokal 24 jam HH:mm (presisi 1 menit, tanpa pembulatan) */
  time: string;
  frequency: HealthReminderFrequency;
  notes: string | null;
  isActive: boolean;
  isCompleted: boolean;
  completedAt: string | null;
  /** Format YYYY-MM-DD saat terakhir ditandai selesai (oleh pengguna aktif) */
  lastCompletedDate: string | null;
  /** Daftar pilihan waktu pemberitahuan sebelum jadwal */
  notificationOffsets: ReminderNotificationOffsetKey[];
  /** Jam lokal (0-23) untuk pemberitahuan H-1, H-2, H-7 */
  dayBeforeHour: number;
  /** Menit lokal (0-59) untuk pemberitahuan H-1, H-2, H-7 */
  dayBeforeMinute: number;
  /** Menit sebelum jadwal untuk opsi 'custom' */
  customOffsetMinutes: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateHealthReminderInput {
  title: string;
  scope?: HealthReminderScope;
  recipientMode?: HealthReminderRecipientMode;
  familyId?: string | null;
  /** Daftar user_id penerima saat scope === 'family' & recipientMode === 'selected' */
  recipientUserIds?: string[];
  /** Peta opsional user_id -> family_member_id untuk relasi penerima */
  recipientMemberIdByUserId?: Record<string, string | null>;
  familyMemberId: string | null;
  familyMemberName: string;
  category: HealthReminderCategory;
  date: string;
  time: string;
  frequency: HealthReminderFrequency;
  timezone?: string;
  notes?: string | null;
  isActive?: boolean;
  notificationOffsets?: ReminderNotificationOffsetKey[];
  dayBeforeHour?: number;
  dayBeforeMinute?: number;
  customOffsetMinutes?: number | null;
}

export interface UpdateHealthReminderInput {
  title?: string;
  scope?: HealthReminderScope;
  recipientMode?: HealthReminderRecipientMode;
  familyId?: string | null;
  recipientUserIds?: string[];
  recipientMemberIdByUserId?: Record<string, string | null>;
  familyMemberId?: string | null;
  familyMemberName?: string;
  category?: HealthReminderCategory;
  date?: string;
  time?: string;
  frequency?: HealthReminderFrequency;
  timezone?: string;
  notes?: string | null;
  isActive?: boolean;
  notificationOffsets?: ReminderNotificationOffsetKey[];
  dayBeforeHour?: number;
  dayBeforeMinute?: number;
  customOffsetMinutes?: number | null;
}

export interface HealthReminderSummary {
  total: number;
  upcoming: number;
  completed: number;
  missed: number;
}

export interface UserNotificationPreferences {
  morningCheckinEnabled: boolean;
  morningCheckinHour: number;
  morningCheckinMinute: number;
  dailyCheckEnabled: boolean;
  dailyCheckHour: number;
  dailyCheckMinute: number;
  eveningReminderEnabled: boolean;
  eveningReminderHour: number;
  eveningReminderMinute: number;
  weeklyCheckinEnabled: boolean;
  /** 1 = Minggu .. 7 = Sabtu (sesuai Expo WeeklyTriggerInput) */
  weeklyCheckinWeekday: number;
  weeklyCheckinHour: number;
  weeklyCheckinMinute: number;
  educationUpdatesEnabled: boolean;
  medicalRecordUpdatesEnabled: boolean;
  /** Preferensi menerima push pengingat kesehatan keluarga (terpisah dari SOS) */
  familyRemindersEnabled: boolean;
  /** Format YYYY-MM-DD saat terakhir pengguna melakukan check-in harian */
  lastCheckinDate: string | null;
  /** Persetujuan eksplisit (opt-in) menerima push SOS dari keluarga terverifikasi */
  sosNotificationsConsent?: boolean;
  updatedAt: string | null;
}

export const DEFAULT_USER_NOTIFICATION_PREFERENCES: UserNotificationPreferences = {
  morningCheckinEnabled: true,
  morningCheckinHour: 7,
  morningCheckinMinute: 0,
  dailyCheckEnabled: true,
  dailyCheckHour: 17,
  dailyCheckMinute: 0,
  eveningReminderEnabled: true,
  eveningReminderHour: 20,
  eveningReminderMinute: 0,
  weeklyCheckinEnabled: true,
  weeklyCheckinWeekday: 1, // Minggu
  weeklyCheckinHour: 19,
  weeklyCheckinMinute: 0,
  educationUpdatesEnabled: true,
  medicalRecordUpdatesEnabled: true,
  familyRemindersEnabled: true,
  lastCheckinDate: null,
  sosNotificationsConsent: false,
  updatedAt: null,
};

export interface ReminderCategoryMeta {
  key: HealthReminderCategory;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  softBg: string;
}

export const REMINDER_CATEGORIES: readonly ReminderCategoryMeta[] = [
  {
    key: 'medication',
    label: 'Minum obat',
    icon: 'medkit-outline',
    tint: '#2563EB',
    softBg: '#EFF6FF',
  },
  {
    key: 'vitamin',
    label: 'Minum vitamin',
    icon: 'nutrition-outline',
    tint: '#0D9488',
    softBg: '#F0FDFA',
  },
  {
    key: 'routine_check',
    label: 'Pemeriksaan kesehatan',
    icon: 'pulse-outline',
    tint: '#3878B8',
    softBg: '#EDF4FC',
  },
  {
    key: 'doctor_visit',
    label: 'Kontrol rumah sakit',
    icon: 'business-outline',
    tint: '#4F46E5',
    softBg: '#EEF2FF',
  },
  {
    key: 'immunization',
    label: 'Imunisasi',
    icon: 'shield-checkmark-outline',
    tint: '#059669',
    softBg: '#ECFDF5',
  },
  {
    key: 'other',
    label: 'Lainnya',
    icon: 'calendar-outline',
    tint: '#53687E',
    softBg: '#F1F5F9',
  },
];

export const REMINDER_FREQUENCIES: ReadonlyArray<{
  key: HealthReminderFrequency;
  label: string;
  shortLabel: string;
}> = [
  { key: 'once', label: 'Sekali', shortLabel: 'Sekali' },
  { key: 'daily', label: 'Setiap hari', shortLabel: 'Harian' },
  { key: 'weekly', label: 'Setiap minggu', shortLabel: 'Mingguan' },
];

export function getReminderCategoryMeta(
  category: HealthReminderCategory
): ReminderCategoryMeta {
  return (
    REMINDER_CATEGORIES.find((item) => item.key === category) ??
    REMINDER_CATEGORIES[REMINDER_CATEGORIES.length - 1]
  );
}

export function getReminderFrequencyLabel(
  frequency: HealthReminderFrequency,
  short = false
): string {
  const found = REMINDER_FREQUENCIES.find((item) => item.key === frequency);
  if (!found) return 'Sekali';
  return short ? found.shortLabel : found.label;
}
