// RUBRIK: Modul 6 — Pemberitahuan Lokal, Terjadwal, Personal, & Smart Daily Reminder CareFam

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getSystemSettings } from './systemSettingsService';
import {
  DEFAULT_DAY_BEFORE_HOUR,
  DEFAULT_DAY_BEFORE_MINUTE,
  DEFAULT_NOTIFICATION_OFFSETS,
  formatOffsetLabel,
  getReminderCategoryMeta,
  HealthReminderItem,
  ReminderNotificationOffsetKey,
  UserNotificationPreferences,
} from '../types/healthReminder';
import {
  computeHealthReminderStatus,
  getLocalDateString,
  getUserHealthRemindersWithMeta,
  hasUnfinishedRemindersToday,
  loadUserNotificationPreferences,
  parseLocalDate,
  parseTimeHHMM,
} from './healthReminderService';

export const EMERGENCY_SOS_CHANNEL_ID = 'carefam-push-alerts';
export const LOCAL_REMINDER_CHANNEL_ID = 'carefam-reminders';
export const CHECKUP_SCHEDULE_CHANNEL_ID = 'carefam-checkups';
export const HEALTH_EDUCATION_CHANNEL_ID = 'carefam-education';

export type CareFamNotificationCategory =
  | 'emergency_sos'
  | 'health_reminder'
  | 'checkup_schedule'
  | 'health_education';

const CAREFAM_CHANNEL_DEFINITIONS: ReadonlyArray<{
  id: string;
  name: string;
  importance: Notifications.AndroidImportance;
  lightColor: string;
  vibrationPattern?: number[];
}> = [
  {
    id: EMERGENCY_SOS_CHANNEL_ID,
    name: 'Emergency SOS CareFam',
    importance: Notifications.AndroidImportance.MAX,
    lightColor: '#DC2626',
    vibrationPattern: [0, 300, 180, 300, 180, 300],
  },
  {
    id: LOCAL_REMINDER_CHANNEL_ID,
    name: 'Pengingat Kesehatan CareFam',
    importance: Notifications.AndroidImportance.HIGH,
    lightColor: '#3878B8',
    vibrationPattern: [0, 200, 120, 200],
  },
  {
    id: CHECKUP_SCHEDULE_CHANNEL_ID,
    name: 'Jadwal Kontrol CareFam',
    importance: Notifications.AndroidImportance.HIGH,
    lightColor: '#3878B8',
    vibrationPattern: [0, 220, 140, 220],
  },
  {
    id: HEALTH_EDUCATION_CHANNEL_ID,
    name: 'Edukasi Kesehatan CareFam',
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: '#3878B8',
  },
];

export function resolveReminderChannelId(category?: string): string {
  if (
    category === 'routine_check' ||
    category === 'doctor_visit' ||
    category === 'pemeriksaan_kesehatan' ||
    category === 'kontrol_rumah_sakit' ||
    category === 'family_checkup'
  ) {
    return CHECKUP_SCHEDULE_CHANNEL_ID;
  }
  return LOCAL_REMINDER_CHANNEL_ID;
}

const PERSONAL_REMINDER_PREFIX = 'carefam-personal-';
const SMART_MORNING_PREFIX = 'carefam-smart-morning-';
const SMART_DAILY_CHECK_PREFIX = 'carefam-smart-daily-check-';
const SMART_EVENING_PREFIX = 'carefam-smart-evening-';
const SMART_WEEKLY_PREFIX = 'carefam-smart-weekly-';
const TEST_DAILY_PREFIX = 'carefam-test-daily-';
const TEST_DELAYED_PREFIX = 'carefam-test-delayed-';

export type ReminderCategory =
  | 'medical_review'
  | 'medication_check'
  | 'family_checkup';

export type ReminderTargetScreen =
  | 'medical-records'
  | 'health-reminder'
  | 'family'
  | 'education'
  | 'emergency-sos';

export interface LocalReminderPayload extends Record<string, unknown> {
  type: 'health_reminder' | 'family_update' | 'education_update' | 'system_notice';
  screen: ReminderTargetScreen;
  reminderKind:
    | 'instant'
    | 'scheduled'
    | 'daily_test'
    | 'personal'
    | 'smart_morning'
    | 'smart_daily_check'
    | 'smart_evening'
    | 'smart_weekly';
  category?: string;
  reminderId?: string;
}

export interface LocalReminderContentInput {
  title: string;
  body: string;
  category: ReminderCategory;
  screen: 'medical-records' | 'health-reminder' | 'family';
}

export type NotificationPermissionState = 'granted' | 'denied' | 'undetermined';

export interface NotificationPermissionCheckResult {
  granted: boolean;
  status: NotificationPermissionState;
  canAskAgain: boolean;
}

let isForegroundHandlerConfigured = false;

function sanitizeUserScope(userId: string): string {
  const cleaned = userId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.slice(0, 32) || 'guest';
}

function getSafeFirstName(displayName?: string | null): string {
  const trimmed = (displayName ?? '').trim();
  if (!trimmed) return 'Keluarga';
  return trimmed.split(/\s+/)[0].slice(0, 24);
}

export function getPersonalReminderNotificationId(
  userId: string,
  reminderId: string
): string {
  const cleanRemId = reminderId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return `${PERSONAL_REMINDER_PREFIX}${sanitizeUserScope(userId)}-${cleanRemId}`;
}

export function getSmartMorningNotificationId(userId: string): string {
  return `${SMART_MORNING_PREFIX}${sanitizeUserScope(userId)}`;
}

export function getSmartDailyCheckNotificationId(userId: string): string {
  return `${SMART_DAILY_CHECK_PREFIX}${sanitizeUserScope(userId)}`;
}

export function getSmartEveningNotificationId(userId: string): string {
  return `${SMART_EVENING_PREFIX}${sanitizeUserScope(userId)}`;
}

export function getSmartWeeklyNotificationId(userId: string): string {
  return `${SMART_WEEKLY_PREFIX}${sanitizeUserScope(userId)}`;
}

export function getTestDailyNotificationId(userId: string): string {
  return `${TEST_DAILY_PREFIX}${sanitizeUserScope(userId)}`;
}

/**
 * CHECKPOINT 1: Konfigurasi Foreground Notification Handler satu kali di root (`app/_layout.tsx`).
 */
export function configureForegroundNotificationHandler(): void {
  if (isForegroundHandlerConfigured || Platform.OS === 'web') {
    return;
  }

  Notifications.setNotificationHandler({
    handleNotification: async (): Promise<Notifications.NotificationBehavior> => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  isForegroundHandlerConfigured = true;
}

async function getVerifiedLocalChannelAsync(): Promise<Notifications.NotificationChannel | null> {
  try {
    const direct = await Notifications.getNotificationChannelAsync(
      LOCAL_REMINDER_CHANNEL_ID
    );
    if (direct && direct.id === LOCAL_REMINDER_CHANNEL_ID) {
      return direct;
    }
    const all = await Notifications.getNotificationChannelsAsync();
    return all.find((ch) => ch.id === LOCAL_REMINDER_CHANNEL_ID) ?? null;
  } catch {
    return null;
  }
}

/**
 * Menyiapkan seluruh Android Notification Channel resmi CareFam sesuai kategori:
 * 1. Emergency SOS (prioritas tertinggi / MAX)
 * 2. Pengingat Kesehatan (prioritas tinggi / HIGH)
 * 3. Jadwal Kontrol (prioritas tinggi / HIGH)
 * 4. Edukasi Kesehatan (prioritas normal / DEFAULT)
 */
export async function ensureAllCareFamNotificationChannelsAsync(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }

  for (const def of CAREFAM_CHANNEL_DEFINITIONS) {
    try {
      await Notifications.setNotificationChannelAsync(def.id, {
        name: def.name,
        importance: def.importance,
        enableVibrate: Boolean(def.vibrationPattern),
        vibrationPattern: def.vibrationPattern,
        showBadge: true,
        lightColor: def.lightColor,
      });
    } catch {
      try {
        await Notifications.setNotificationChannelAsync(def.id, {
          name: def.name,
          importance: def.importance,
        });
      } catch {
        // Lanjutkan ke channel berikutnya bila satu channel gagal
      }
    }
  }
}

/**
 * Menyiapkan dan memverifikasi Android Notification Channel lokal CareFam.
 */
export async function ensureLocalNotificationChannelAsync(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return false;
  }

  await ensureAllCareFamNotificationChannelsAsync();

  const verified = await getVerifiedLocalChannelAsync();
  return Boolean(
    verified && verified.importance !== Notifications.AndroidImportance.NONE
  );
}

function normalizePermissionStatus(
  status: Notifications.PermissionStatus,
  granted: boolean
): NotificationPermissionState {
  if (granted || status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

export async function getNotificationPermissionStateAsync(): Promise<NotificationPermissionCheckResult> {
  if (Platform.OS === 'web') {
    return { granted: false, status: 'denied', canAskAgain: false };
  }

  const current = await Notifications.getPermissionsAsync();
  const isGranted =
    current.granted ||
    current.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

  return {
    granted: isGranted,
    status: normalizePermissionStatus(current.status, isGranted),
    canAskAgain: current.canAskAgain,
  };
}

export async function ensureNotificationPermissionAsync(): Promise<NotificationPermissionCheckResult> {
  if (Platform.OS === 'web') {
    return { granted: false, status: 'denied', canAskAgain: false };
  }

  const existing = await getNotificationPermissionStateAsync();
  if (existing.granted || !existing.canAskAgain) {
    return existing;
  }

  const requested = await Notifications.requestPermissionsAsync({
    ios: {
      allowAlert: true,
      allowBadge: false,
      allowSound: true,
    },
  });

  const isGranted =
    requested.granted ||
    requested.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

  return {
    granted: isGranted,
    status: normalizePermissionStatus(requested.status, isGranted),
    canAskAgain: requested.canAskAgain,
  };
}

async function cancelNotificationSafeAsync(identifier: string): Promise<void> {
  if (Platform.OS === 'web' || !identifier.trim()) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  } catch {
    // Abaikan bila identifier belum ada pada antrean OS
  }
}

// =============================================================================
// 1. INSTANT LOCAL NOTIFICATION (Pengujian Praktikum & UAP)
// =============================================================================

export async function sendInstantLocalNotification(
  input: LocalReminderContentInput
): Promise<string> {
  if (Platform.OS === 'web') {
    throw new Error(
      'Notifikasi lokal expo-notifications hanya didukung pada perangkat Android atau iOS.'
    );
  }

  const isChannelReady = await ensureLocalNotificationChannelAsync();

  const payload: LocalReminderPayload = {
    type: 'health_reminder',
    screen: input.screen,
    reminderKind: 'instant',
    category: input.category,
  };

  return Notifications.scheduleNotificationAsync({
    content: {
      title: input.title,
      body: input.body,
      sound: true,
      data: payload,
    },
    trigger:
      Platform.OS === 'android' && isChannelReady
        ? { channelId: LOCAL_REMINDER_CHANNEL_ID }
        : null,
  });
}

// =============================================================================
// 2. TIME INTERVAL NOTIFICATION (Pengujian Praktikum & UAP — Delay 5/10/30/60s)
// =============================================================================

export async function scheduleDelayedLocalNotification(
  input: LocalReminderContentInput,
  delaySeconds: number,
  userId?: string
): Promise<string> {
  if (Platform.OS === 'web') {
    throw new Error(
      'Penjadwalan notifikasi lokal expo-notifications hanya didukung pada perangkat Android atau iOS.'
    );
  }

  if (!Number.isFinite(delaySeconds) || delaySeconds < 1) {
    throw new Error('Durasi tunda notifikasi harus minimal 1 detik.');
  }

  const isChannelReady = await ensureLocalNotificationChannelAsync();

  const payload: LocalReminderPayload = {
    type: 'health_reminder',
    screen: input.screen,
    reminderKind: 'scheduled',
    category: input.category,
  };

  const trigger: Notifications.TimeIntervalTriggerInput = {
    type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
    seconds: Math.round(delaySeconds),
    repeats: false,
    ...(Platform.OS === 'android' && isChannelReady
      ? { channelId: LOCAL_REMINDER_CHANNEL_ID }
      : {}),
  };

  const identifier = userId?.trim()
    ? `${TEST_DELAYED_PREFIX}${sanitizeUserScope(userId)}-${Date.now()}`
    : undefined;

  return Notifications.scheduleNotificationAsync({
    ...(identifier ? { identifier } : {}),
    content: {
      title: input.title,
      body: input.body,
      sound: true,
      data: payload,
    },
    trigger,
  });
}

// =============================================================================
// 3. DAILY TEST NOTIFICATION (Pengujian Praktikum & UAP — Trigger DAILY)
// =============================================================================

export async function scheduleDailyTestNotificationAsync(
  userId: string,
  hour: number,
  minute: number
): Promise<string> {
  if (Platform.OS === 'web') {
    throw new Error(
      'Pengujian notifikasi harian hanya didukung pada perangkat Android atau iOS.'
    );
  }

  const isChannelReady = await ensureLocalNotificationChannelAsync();
  const identifier = getTestDailyNotificationId(userId);
  await cancelNotificationSafeAsync(identifier);

  const hh = hour.toString().padStart(2, '0');
  const mm = minute.toString().padStart(2, '0');

  const payload: LocalReminderPayload = {
    type: 'health_reminder',
    screen: 'health-reminder',
    reminderKind: 'daily_test',
  };

  const trigger: Notifications.DailyTriggerInput = {
    type: Notifications.SchedulableTriggerInputTypes.DAILY,
    hour,
    minute,
    ...(Platform.OS === 'android' && isChannelReady
      ? { channelId: LOCAL_REMINDER_CHANNEL_ID }
      : {}),
  };

  return Notifications.scheduleNotificationAsync({
    identifier,
    content: {
      title: 'Pengingat Harian CareFam',
      body: `Pengujian notifikasi harian terjadwal pukul ${hh}:${mm}.`,
      sound: true,
      data: payload,
    },
    trigger,
  });
}

export async function cancelDailyTestNotificationAsync(
  userId: string
): Promise<void> {
  await cancelNotificationSafeAsync(getTestDailyNotificationId(userId));
}

export async function isNotificationStillScheduledAsync(
  notificationId: string
): Promise<boolean> {
  if (Platform.OS === 'web' || !notificationId.trim()) {
    return false;
  }

  const allScheduled = await Notifications.getAllScheduledNotificationsAsync();
  return allScheduled.some((item) => item.identifier === notificationId);
}

export async function cancelLocalNotificationById(
  notificationId: string
): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error(
      'Pembatalan notifikasi lokal hanya didukung pada perangkat Android atau iOS.'
    );
  }

  const trimmedId = notificationId.trim();
  if (!trimmedId) {
    throw new Error('ID notifikasi tidak valid untuk dibatalkan.');
  }

  await Notifications.cancelScheduledNotificationAsync(trimmedId);
}

// =============================================================================
// 4. PERSONAL SCHEDULED NOTIFICATION (Once / Daily / Weekly + Multi Pre-Schedule Offsets)
// =============================================================================

export interface PersonalReminderTriggerSpec {
  offsetKey: ReminderNotificationOffsetKey;
  /** Suffix tambahan bila 1 offset dijadwalkan ke beberapa tanggal DATE (mis. start_date masa depan) */
  instanceKey?: string;
  label: string;
  body: string;
  triggerType: 'date' | 'daily' | 'weekly';
  date?: Date;
  weekday?: number;
  hour?: number;
  minute?: number;
}

export function getPersonalReminderOffsetNotificationId(
  userId: string,
  reminderId: string,
  offsetKey: ReminderNotificationOffsetKey,
  instanceKey?: string
): string {
  const base = `${getPersonalReminderNotificationId(userId, reminderId)}::${offsetKey}`;
  return instanceKey ? `${base}::${instanceKey}` : base;
}

/**
 * Menghitung seluruh jadwal pemicu notifikasi (tepat waktu, menit/jam sebelumnya, H-1/H-2/H-7, dan khusus)
 * secara eksak tanpa pembulatan, mengikuti zona waktu lokal perangkat, dan melewati waktu yang sudah berlalu.
 */
export function computePersonalReminderTriggerSpecs(
  item: HealthReminderItem,
  now: Date = new Date()
): PersonalReminderTriggerSpec[] {
  const { hour, minute } = parseTimeHHMM(item.time);
  const categoryMeta = getReminderCategoryMeta(item.category);
  const offsets: ReminderNotificationOffsetKey[] =
    item.notificationOffsets && item.notificationOffsets.length > 0
      ? item.notificationOffsets
      : [...DEFAULT_NOTIFICATION_OFFSETS];

  const dayBeforeHour =
    typeof item.dayBeforeHour === 'number'
      ? Math.max(0, Math.min(23, Math.floor(item.dayBeforeHour)))
      : DEFAULT_DAY_BEFORE_HOUR;
  const dayBeforeMinute =
    typeof item.dayBeforeMinute === 'number'
      ? Math.max(0, Math.min(59, Math.floor(item.dayBeforeMinute)))
      : DEFAULT_DAY_BEFORE_MINUTE;

  const specs: PersonalReminderTriggerSpec[] = [];
  const seenKeys = new Set<string>();

  const buildBody = (offsetKey: ReminderNotificationOffsetKey): string => {
    if (offsetKey === 'at_time') {
      return `Waktunya ${categoryMeta.label.toLowerCase()} (${item.time}). Ketuk untuk melihat jadwal di CareFam.`;
    }
    const offsetText = formatOffsetLabel(offsetKey, {
      dayBeforeHour,
      dayBeforeMinute,
      customOffsetMinutes: item.customOffsetMinutes,
    });
    return `Pengingat ${offsetText}: ${categoryMeta.label.toLowerCase()} dijadwalkan pukul ${item.time}.`;
  };

  const resolveMinutesBefore = (
    offsetKey: ReminderNotificationOffsetKey
  ): number | null => {
    if (offsetKey === 'at_time') return 0;
    if (offsetKey === 'before_15m') return 15;
    if (offsetKey === 'before_30m') return 30;
    if (offsetKey === 'before_1h') return 60;
    if (offsetKey === 'custom') {
      return typeof item.customOffsetMinutes === 'number' &&
        item.customOffsetMinutes >= 1
        ? Math.floor(item.customOffsetMinutes)
        : null;
    }
    return null;
  };

  const resolveDaysBefore = (
    offsetKey: ReminderNotificationOffsetKey
  ): number | null => {
    if (offsetKey === 'h_minus_1') return 1;
    if (offsetKey === 'h_minus_2') return 2;
    if (offsetKey === 'h_minus_7') return 7;
    return null;
  };

  for (const offsetKey of offsets) {
    if (seenKeys.has(offsetKey)) continue;
    seenKeys.add(offsetKey);

    const minsBefore = resolveMinutesBefore(offsetKey);
    const daysBefore = resolveDaysBefore(offsetKey);
    const label = formatOffsetLabel(offsetKey, {
      dayBeforeHour,
      dayBeforeMinute,
      customOffsetMinutes: item.customOffsetMinutes,
    });

    if (item.frequency === 'once') {
      const parsedDate = parseLocalDate(item.date);
      if (!parsedDate) continue;

      let fireDate: Date | null = null;
      if (daysBefore !== null) {
        fireDate = new Date(
          parsedDate.getFullYear(),
          parsedDate.getMonth(),
          parsedDate.getDate() - daysBefore,
          dayBeforeHour,
          dayBeforeMinute,
          0,
          0
        );
      } else if (minsBefore !== null) {
        const baseSchedule = new Date(
          parsedDate.getFullYear(),
          parsedDate.getMonth(),
          parsedDate.getDate(),
          hour,
          minute,
          0,
          0
        );
        fireDate = new Date(baseSchedule.getTime() - minsBefore * 60_000);
      }

      // Jangan menjadwalkan waktu yang sudah berlalu
      if (fireDate && fireDate.getTime() > now.getTime()) {
        specs.push({
          offsetKey,
          label,
          body: buildBody(offsetKey),
          triggerType: 'date',
          date: fireDate,
        });
      }
      continue;
    }

    if (item.frequency === 'daily') {
      // Pengingat harian sudah berulang tiap hari; offset berbasis H-1/H-2/H-7 tidak berlaku
      if (minsBefore === null) continue;

      const todayStr = getLocalDateString(now);
      const parsedStart = parseLocalDate(item.date);

      // Hormati start_date masa depan: jangan jadwalkan trigger DAILY yang mulai berbunyi sebelum start_date.
      // Gunakan trigger DATE eksak mulai start_date untuk 7 hari ke depan sampai tanggal mulai tiba.
      if (parsedStart && item.date > todayStr) {
        for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
          const occDate = new Date(
            parsedStart.getFullYear(),
            parsedStart.getMonth(),
            parsedStart.getDate() + dayOffset,
            hour,
            minute,
            0,
            0
          );
          const fireDate = new Date(occDate.getTime() - minsBefore * 60_000);
          if (fireDate.getTime() > now.getTime()) {
            specs.push({
              offsetKey,
              instanceKey: getLocalDateString(occDate),
              label,
              body: buildBody(offsetKey),
              triggerType: 'date',
              date: fireDate,
            });
          }
        }
        continue;
      }

      const totalScheduleMinutes = hour * 60 + minute;
      const shiftedMinutes =
        (((totalScheduleMinutes - minsBefore) % 1440) + 1440) % 1440;
      const triggerHour = Math.floor(shiftedMinutes / 60);
      const triggerMinute = shiftedMinutes % 60;

      specs.push({
        offsetKey,
        label,
        body: buildBody(offsetKey),
        triggerType: 'daily',
        hour: triggerHour,
        minute: triggerMinute,
      });
      continue;
    }

    // Frequency 'weekly' (Expo weekday: 1 = Minggu .. 7 = Sabtu)
    const todayStr = getLocalDateString(now);
    const anchor = parseLocalDate(item.date) ?? now;

    // Hormati start_date masa depan untuk pengingat mingguan: jadwalkan 2 occurrence DATE pertama mulai start_date
    if (parseLocalDate(item.date) && item.date > todayStr) {
      for (let weekIdx = 0; weekIdx < 2; weekIdx += 1) {
        const occDate = new Date(
          anchor.getFullYear(),
          anchor.getMonth(),
          anchor.getDate() + weekIdx * 7,
          hour,
          minute,
          0,
          0
        );
        let fireDate: Date | null = null;
        if (daysBefore !== null) {
          fireDate = new Date(
            occDate.getFullYear(),
            occDate.getMonth(),
            occDate.getDate() - daysBefore,
            dayBeforeHour,
            dayBeforeMinute,
            0,
            0
          );
        } else if (minsBefore !== null) {
          fireDate = new Date(occDate.getTime() - minsBefore * 60_000);
        }
        if (fireDate && fireDate.getTime() > now.getTime()) {
          specs.push({
            offsetKey,
            instanceKey: getLocalDateString(occDate),
            label,
            body: buildBody(offsetKey),
            triggerType: 'date',
            date: fireDate,
          });
        }
      }
      continue;
    }

    const baseDayIndex = anchor.getDay(); // 0..6

    if (daysBefore !== null) {
      const shiftedDayIndex = (((baseDayIndex - daysBefore) % 7) + 7) % 7;
      specs.push({
        offsetKey,
        label,
        body: buildBody(offsetKey),
        triggerType: 'weekly',
        weekday: shiftedDayIndex + 1,
        hour: dayBeforeHour,
        minute: dayBeforeMinute,
      });
      continue;
    }

    if (minsBefore !== null) {
      const weekMinutes = 7 * 1440;
      const baseWeekMinutes = baseDayIndex * 1440 + hour * 60 + minute;
      const shiftedWeekMinutes =
        (((baseWeekMinutes - minsBefore) % weekMinutes) + weekMinutes) %
        weekMinutes;
      const shiftedDayIndex = Math.floor(shiftedWeekMinutes / 1440);
      const dayRemainder = shiftedWeekMinutes % 1440;
      const triggerHour = Math.floor(dayRemainder / 60);
      const triggerMinute = dayRemainder % 60;

      specs.push({
        offsetKey,
        label,
        body: buildBody(offsetKey),
        triggerType: 'weekly',
        weekday: shiftedDayIndex + 1,
        hour: triggerHour,
        minute: triggerMinute,
      });
    }
  }

  return specs;
}

/**
 * Membatalkan SELURUH notifikasi (baik identifier lama maupun semua offset)
 * untuk satu pengingat pribadi secara spesifik tanpa memanggil cancelAllScheduledNotificationsAsync().
 */
export async function cancelPersonalReminderNotificationAsync(
  userId: string,
  reminderId: string
): Promise<void> {
  if (Platform.OS === 'web' || !userId.trim() || !reminderId.trim()) return;

  const baseId = getPersonalReminderNotificationId(userId, reminderId);
  await cancelNotificationSafeAsync(baseId);

  try {
    const allScheduled = await Notifications.getAllScheduledNotificationsAsync();
    const matching = allScheduled.filter(
      (req) =>
        req.identifier === baseId || req.identifier.startsWith(`${baseId}::`)
    );
    for (const req of matching) {
      await cancelNotificationSafeAsync(req.identifier);
    }
  } catch {
    // Fallback batalkan seluruh offset yang dikenal bila query daftar gagal
    const knownOffsets: readonly ReminderNotificationOffsetKey[] = [
      'at_time',
      'before_15m',
      'before_30m',
      'before_1h',
      'h_minus_1',
      'h_minus_2',
      'h_minus_7',
      'custom',
    ];
    for (const key of knownOffsets) {
      await cancelNotificationSafeAsync(`${baseId}::${key}`);
    }
  }
}

/**
 * Menjadwalkan atau membatalkan seluruh offset notifikasi untuk satu pengingat pribadi
 * secara idempotent (membatalkan seluruh jadwal lama pengingat ini terlebih dahulu agar
 * tidak pernah terduplikasi). Pesan lock-screen dibuat ringkas tanpa catatan klinis sensitif.
 */
export async function syncPersonalReminderNotificationAsync(
  userId: string,
  item: HealthReminderItem,
  requestPermission = false
): Promise<boolean> {
  if (Platform.OS === 'web' || !userId.trim()) {
    return false;
  }

  // Batalkan seluruh offset lama milik pengingat ini sebelum menyusun ulang
  await cancelPersonalReminderNotificationAsync(userId, item.id);

  // Pengingat keluarga menggunakan remote push server-side sebagai mekanisme utama
  // agar tidak pernah terduplikasi dengan local notification.
  if (item.scope !== 'personal' || item.userId !== userId) {
    return false;
  }

  const currentStatus = computeHealthReminderStatus(item);
  if (!item.isActive || (item.frequency === 'once' && currentStatus === 'completed')) {
    return false;
  }

  const permission = requestPermission
    ? await ensureNotificationPermissionAsync()
    : await getNotificationPermissionStateAsync();

  if (!permission.granted) {
    return false;
  }

  const specs = computePersonalReminderTriggerSpecs(item, new Date());
  if (specs.length === 0) {
    return false;
  }

  const isChannelReady = await ensureLocalNotificationChannelAsync();
  const targetChannelId = resolveReminderChannelId(item.category);
  const isCheckupCategory = targetChannelId === CHECKUP_SCHEDULE_CHANNEL_ID;
  const channelField =
    Platform.OS === 'android' && isChannelReady
      ? { channelId: targetChannelId }
      : {};
  const notifTitle = isCheckupCategory
    ? `Jadwal Kontrol: ${item.title}`
    : item.title;

  let scheduledCount = 0;

  for (const spec of specs) {
    const identifier = getPersonalReminderOffsetNotificationId(
      userId,
      item.id,
      spec.offsetKey,
      spec.instanceKey
    );

    const payload: LocalReminderPayload = {
      type: 'health_reminder',
      screen: 'health-reminder',
      reminderKind: 'personal',
      category: item.category,
      reminderId: item.id,
      offsetKey: spec.offsetKey,
    };

    if (spec.triggerType === 'daily' && spec.hour !== undefined && spec.minute !== undefined) {
      const trigger: Notifications.DailyTriggerInput = {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: spec.hour,
        minute: spec.minute,
        ...channelField,
      };
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: notifTitle,
          body: spec.body,
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          interruptionLevel: 'active',
          data: payload,
        },
        trigger,
      });
      scheduledCount += 1;
      continue;
    }

    if (
      spec.triggerType === 'weekly' &&
      spec.weekday !== undefined &&
      spec.hour !== undefined &&
      spec.minute !== undefined
    ) {
      const trigger: Notifications.WeeklyTriggerInput = {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday: spec.weekday,
        hour: spec.hour,
        minute: spec.minute,
        ...channelField,
      };
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: notifTitle,
          body: spec.body,
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          interruptionLevel: 'active',
          data: payload,
        },
        trigger,
      });
      scheduledCount += 1;
      continue;
    }

    if (spec.triggerType === 'date' && spec.date && spec.date.getTime() > Date.now()) {
      const trigger: Notifications.DateTriggerInput = {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: spec.date,
        ...channelField,
      };
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: notifTitle,
          body: spec.body,
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          interruptionLevel: 'active',
          data: payload,
        },
        trigger,
      });
      scheduledCount += 1;
    }
  }

  return scheduledCount > 0;
}

export async function syncAllPersonalReminderNotificationsAsync(
  userId: string,
  items: readonly HealthReminderItem[],
  options: { isAuthoritative?: boolean } = {}
): Promise<void> {
  if (Platform.OS === 'web' || !userId.trim()) return;

  const isAuthoritative = options.isAuthoritative === true;
  const userPersonalPrefix = `${PERSONAL_REMINDER_PREFIX}${sanitizeUserScope(userId)}-`;

  // 1. Pembersihan orphan local notification HANYA saat hasil dari server otoritatif
  //    (menghapus jadwal lokal yang sudah dihapus di DB, dinonaktifkan, hilang akses, atau beralih ke family remote push)
  if (isAuthoritative) {
    const activePersonalBaseIds = new Set<string>();
    for (const item of items) {
      if (
        item.scope === 'personal' &&
        item.userId === userId &&
        item.isActive &&
        !(item.frequency === 'once' && computeHealthReminderStatus(item) === 'completed')
      ) {
        activePersonalBaseIds.add(
          getPersonalReminderNotificationId(userId, item.id)
        );
      }
    }

    try {
      const allScheduled = await Notifications.getAllScheduledNotificationsAsync();
      for (const req of allScheduled) {
        if (!req.identifier.startsWith(userPersonalPrefix)) continue;
        const baseId = req.identifier.split('::')[0];
        if (!activePersonalBaseIds.has(baseId)) {
          await cancelNotificationSafeAsync(req.identifier);
        }
      }
    } catch {
      // Abaikan bila OS gagal mengembalikan daftar terjadwal
    }
  }

  const perm = await getNotificationPermissionStateAsync();
  if (!perm.granted) return;

  // 2. Sinkronkan pengingat pribadi milik user (pengingat family akan otomatis dibatalkan jadwal lokal lamanya)
  for (const item of items) {
    try {
      await syncPersonalReminderNotificationAsync(userId, item, false);
    } catch {
      // Lanjutkan ke jadwal berikutnya bila satu jadwal gagal
    }
  }
}

let inFlightUserSync: { userId: string; promise: Promise<void> } | null = null;

/**
 * Sinkronisasi terpadu pengingat pribadi & Smart Daily Reminder saat login,
 * aplikasi dibuka/aktif kembali, atau keanggotaan grup keluarga berubah.
 * Dilindungi deduplikasi in-flight agar tidak terjadi race condition.
 */
export async function syncHealthRemindersForUserAsync(params: {
  userId: string;
  displayName?: string | null;
}): Promise<void> {
  const { userId, displayName } = params;
  if (Platform.OS === 'web' || !userId.trim()) return;

  if (inFlightUserSync && inFlightUserSync.userId === userId) {
    return inFlightUserSync.promise;
  }

  const run = (async () => {
    try {
      const [fetchRes, prefs, perm] = await Promise.all([
        getUserHealthRemindersWithMeta(userId),
        loadUserNotificationPreferences(userId),
        getNotificationPermissionStateAsync(),
      ]);

      await syncAllPersonalReminderNotificationsAsync(userId, fetchRes.items, {
        isAuthoritative: fetchRes.isAuthoritative,
      });

      if (perm.granted) {
        await syncSmartDailyRemindersAsync({
          userId,
          displayName,
          preferences: prefs,
          reminders: fetchRes.items,
          requestPermission: false,
        });
      }
    } catch {
      // Jangan mengganggu startup/foreground bila jaringan sedang tidak tersedia
    }
  })();

  inFlightUserSync = { userId, promise: run };
  try {
    await run;
  } finally {
    if (inFlightUserSync?.promise === run) {
      inFlightUserSync = null;
    }
  }
}

// =============================================================================
// 5. CAREFAM SMART DAILY REMINDER (Local Scheduled + Activity-Aware Conditional)
// =============================================================================

/**
 * Menyelaraskan CareFam Smart Daily Reminder sesuai preferensi & aktivitas pengguna:
 * - Morning Check-in (DAILY) & Weekly Check-in (WEEKLY): penjadwalan lokal rutin.
 * - Daily Health Check (17:00) & Evening Reminder (20:00): penjadwalan kondisional (DATE)
 *   untuk hari ini yang HANYA dijadwalkan bila aktivitas terkait belum selesai (dan dibatalkan
 *   seketika setelah pengguna check-in atau menyelesaikan jadwal hari ini).
 *
 * Catatan arsitektur:
 * Evaluasi aktivitas lintas hari saat aplikasi tidak pernah dibuka memerlukan backend scheduler
 * (mis. Supabase Edge Function + cron) dan remote push notification (FCM/APNs).
 */
export async function syncSmartDailyRemindersAsync(params: {
  userId: string;
  displayName?: string | null;
  preferences: UserNotificationPreferences;
  reminders: readonly HealthReminderItem[];
  requestPermission?: boolean;
}): Promise<{ granted: boolean }> {
  const {
    userId,
    displayName,
    preferences,
    reminders,
    requestPermission = false,
  } = params;

  if (Platform.OS === 'web' || !userId.trim()) {
    return { granted: false };
  }

  const morningId = getSmartMorningNotificationId(userId);
  const dailyCheckId = getSmartDailyCheckNotificationId(userId);
  const eveningId = getSmartEveningNotificationId(userId);
  const weeklyId = getSmartWeeklyNotificationId(userId);

  // Selalu batalkan jadwal lama spesifik pengguna sebelum menyusun ulang (cegah duplikasi)
  await cancelNotificationSafeAsync(morningId);
  await cancelNotificationSafeAsync(dailyCheckId);
  await cancelNotificationSafeAsync(eveningId);
  await cancelNotificationSafeAsync(weeklyId);

  try {
    const { settings } = await getSystemSettings();
    if (!settings.smartReminderEnabled) {
      return { granted: true };
    }
  } catch {
    // Lanjutkan dengan default aktif bila settings tidak tersedia
  }

  const anyEnabled =
    preferences.morningCheckinEnabled ||
    preferences.dailyCheckEnabled ||
    preferences.eveningReminderEnabled ||
    preferences.weeklyCheckinEnabled;

  if (!anyEnabled) {
    return { granted: true };
  }

  const permission = requestPermission
    ? await ensureNotificationPermissionAsync()
    : await getNotificationPermissionStateAsync();

  if (!permission.granted) {
    return { granted: false };
  }

  const isChannelReady = await ensureLocalNotificationChannelAsync();
  const channelField =
    Platform.OS === 'android' && isChannelReady
      ? { channelId: LOCAL_REMINDER_CHANNEL_ID }
      : {};

  const firstName = getSafeFirstName(displayName);
  const now = new Date();
  const todayStr = getLocalDateString(now);

  // A. Morning Check-in (DAILY rutin)
  if (preferences.morningCheckinEnabled) {
    const payload: LocalReminderPayload = {
      type: 'health_reminder',
      screen: 'health-reminder',
      reminderKind: 'smart_morning',
    };
    await Notifications.scheduleNotificationAsync({
      identifier: morningId,
      content: {
        title: `Selamat pagi, ${firstName}`,
        body: 'Yuk cek jadwal kesehatan keluarga Anda hari ini di CareFam.',
        sound: true,
        data: payload,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: preferences.morningCheckinHour,
        minute: preferences.morningCheckinMinute,
        ...channelField,
      },
    });
  }

  // B. Daily Health Check (Kondisional — hanya bila belum check-in hari ini)
  const hasCheckedInToday = preferences.lastCheckinDate === todayStr;
  if (preferences.dailyCheckEnabled && !hasCheckedInToday) {
    const checkDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      preferences.dailyCheckHour,
      preferences.dailyCheckMinute,
      0,
      0
    );

    if (checkDate.getTime() > now.getTime()) {
      const payload: LocalReminderPayload = {
        type: 'health_reminder',
        screen: 'health-reminder',
        reminderKind: 'smart_daily_check',
      };
      await Notifications.scheduleNotificationAsync({
        identifier: dailyCheckId,
        content: {
          title: `Halo ${firstName}, sudah check-in hari ini?`,
          body: 'Luangkan sejenak untuk memeriksa status jadwal kesehatan harian keluarga.',
          sound: true,
          data: payload,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: checkDate,
          ...channelField,
        },
      });
    }
  }

  // C. Evening Reminder (Kondisional — hanya bila masih ada jadwal hari ini yang belum selesai)
  const hasPendingToday = hasUnfinishedRemindersToday(reminders, now);
  if (preferences.eveningReminderEnabled && hasPendingToday) {
    const eveningDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      preferences.eveningReminderHour,
      preferences.eveningReminderMinute,
      0,
      0
    );

    if (eveningDate.getTime() > now.getTime()) {
      const payload: LocalReminderPayload = {
        type: 'health_reminder',
        screen: 'health-reminder',
        reminderKind: 'smart_evening',
      };
      await Notifications.scheduleNotificationAsync({
        identifier: eveningId,
        content: {
          title: `${firstName}, ada jadwal yang belum selesai`,
          body: 'Masih ada pengingat kesehatan hari ini yang menunggu ditandai selesai.',
          sound: true,
          data: payload,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: eveningDate,
          ...channelField,
        },
      });
    }
  }

  // D. Weekly Check-in (WEEKLY — default Minggu 19:00)
  if (preferences.weeklyCheckinEnabled) {
    const payload: LocalReminderPayload = {
      type: 'family_update',
      screen: 'family',
      reminderKind: 'smart_weekly',
    };
    await Notifications.scheduleNotificationAsync({
      identifier: weeklyId,
      content: {
        title: `Ringkasan Mingguan CareFam`,
        body: `Halo ${firstName}, tinjau perkembangan jadwal kesehatan keluarga minggu ini.`,
        sound: true,
        priority: Notifications.AndroidNotificationPriority.DEFAULT,
        interruptionLevel: 'passive',
        data: payload,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday: preferences.weeklyCheckinWeekday,
        hour: preferences.weeklyCheckinHour,
        minute: preferences.weeklyCheckinMinute,
        ...channelField,
      },
    });
  }

  return { granted: true };
}

/**
 * Mengirim notifikasi lokal kategori Edukasi Kesehatan dengan prioritas normal (DEFAULT / passive).
 */
export async function sendHealthEducationNotificationAsync(params: {
  title: string;
  body: string;
  articleId?: string;
}): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  const perm = await getNotificationPermissionStateAsync();
  if (!perm.granted) return null;

  await ensureAllCareFamNotificationChannelsAsync();

  return Notifications.scheduleNotificationAsync({
    content: {
      title: params.title.trim() || 'Edukasi Kesehatan CareFam',
      body: params.body.trim() || 'Artikel kesehatan keluarga baru tersedia di CareFam.',
      sound: false,
      priority: Notifications.AndroidNotificationPriority.DEFAULT,
      interruptionLevel: 'passive',
      data: {
        type: 'education_update',
        screen: 'education',
        ...(params.articleId ? { articleId: params.articleId } : {}),
      },
    },
    trigger:
      Platform.OS === 'android'
        ? { channelId: HEALTH_EDUCATION_CHANNEL_ID }
        : null,
  });
}

// =============================================================================
// 6. PEMBERSIHAN TERISOLASI PER AKUN SAAT LOGOUT / GANTI AKUN
// =============================================================================

/**
 * Membatalkan seluruh notifikasi lokal terjadwal milik satu akun pengguna tertentu
 * berdasarkan prefix identifier miliknya, tanpa memakai cancelAllScheduledNotificationsAsync().
 */
export async function clearUserScopedLocalNotificationsAsync(
  userId: string
): Promise<void> {
  if (Platform.OS === 'web' || !userId.trim()) return;

  const scope = sanitizeUserScope(userId);
  const ownedPrefixes = [
    `${PERSONAL_REMINDER_PREFIX}${scope}-`,
    `${SMART_MORNING_PREFIX}${scope}`,
    `${SMART_DAILY_CHECK_PREFIX}${scope}`,
    `${SMART_EVENING_PREFIX}${scope}`,
    `${SMART_WEEKLY_PREFIX}${scope}`,
    `${TEST_DAILY_PREFIX}${scope}`,
    `${TEST_DELAYED_PREFIX}${scope}-`,
  ];

  try {
    const allScheduled = await Notifications.getAllScheduledNotificationsAsync();
    const toCancel = allScheduled.filter((req) =>
      ownedPrefixes.some((prefix) => req.identifier.startsWith(prefix))
    );

    for (const req of toCancel) {
      await cancelNotificationSafeAsync(req.identifier);
    }
  } catch {
    // Fallback batalkan identifier tetap yang diketahui
    await cancelNotificationSafeAsync(getSmartMorningNotificationId(userId));
    await cancelNotificationSafeAsync(getSmartDailyCheckNotificationId(userId));
    await cancelNotificationSafeAsync(getSmartEveningNotificationId(userId));
    await cancelNotificationSafeAsync(getSmartWeeklyNotificationId(userId));
    await cancelNotificationSafeAsync(getTestDailyNotificationId(userId));
  }
}
