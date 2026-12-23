import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  CreateHealthReminderInput,
  DEFAULT_DAY_BEFORE_HOUR,
  DEFAULT_DAY_BEFORE_MINUTE,
  DEFAULT_NOTIFICATION_OFFSETS,
  DEFAULT_USER_NOTIFICATION_PREFERENCES,
  HealthReminderCategory,
  HealthReminderFrequency,
  HealthReminderItem,
  HealthReminderStatus,
  HealthReminderSummary,
  ReminderNotificationOffsetKey,
  UpdateHealthReminderInput,
  UserNotificationPreferences,
} from '../types/healthReminder';

const REMINDERS_STORAGE_PREFIX = 'carefam_health_reminders_v1_';
const PREFS_STORAGE_PREFIX = 'carefam_notif_prefs_v1_';

interface DbHealthReminderRow {
  id: string;
  user_id?: string | null;
  family_member_id: string | null;
  title: string;
  reminder_type: string;
  frequency: string;
  start_date: string;
  reminder_time: string;
  dosage?: string | null;
  notes?: string | null;
  is_active: boolean;
  is_completed?: boolean | null;
  completed_at?: string | null;
  last_completed_date?: string | null;
  notification_offsets?: unknown;
  day_before_hour?: number | null;
  day_before_minute?: number | null;
  custom_offset_minutes?: number | null;
  created_at: string;
  updated_at: string;
  family_members?: { name?: string | null } | { name?: string | null }[] | null;
}

interface DbNotificationPrefsRow {
  user_id: string;
  morning_checkin_enabled: boolean;
  morning_checkin_hour: number;
  morning_checkin_minute: number;
  daily_check_enabled: boolean;
  daily_check_hour: number;
  daily_check_minute: number;
  evening_reminder_enabled: boolean;
  evening_reminder_hour: number;
  evening_reminder_minute: number;
  weekly_checkin_enabled: boolean;
  weekly_checkin_weekday: number;
  weekly_checkin_hour: number;
  weekly_checkin_minute: number;
  education_updates_enabled: boolean;
  medical_record_updates_enabled: boolean;
  last_checkin_date: string | null;
  sos_notifications_consent?: boolean | null;
  updated_at: string | null;
}

const reminderListeners = new Set<() => void>();

export function subscribeHealthReminders(listener: () => void): () => void {
  reminderListeners.add(listener);
  return () => {
    reminderListeners.delete(listener);
  };
}

function notifyHealthReminderSubscribers(): void {
  reminderListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Abaikan error listener individual
    }
  });
}

function sanitizeScope(userId: string): string {
  const cleaned = userId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.slice(0, 36) || 'default';
}

function getRemindersCacheKey(userId: string): string {
  return `${REMINDERS_STORAGE_PREFIX}${sanitizeScope(userId)}`;
}

function getPrefsCacheKey(userId: string): string {
  return `${PREFS_STORAGE_PREFIX}${sanitizeScope(userId)}`;
}

async function readStorageAsync(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.localStorage) return null;
      return window.localStorage.getItem(key);
    }
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeStorageAsync(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
      return;
    }
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Abaikan kegagalan cache lokal bila storage terbatas
  }
}

export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function normalizeTimeHHMM(rawTime: string): string {
  const parts = rawTime.trim().split(':');
  const hh = Number.parseInt(parts[0] ?? '8', 10);
  const mm = Number.parseInt(parts[1] ?? '0', 10);
  const safeH = Number.isFinite(hh) ? Math.max(0, Math.min(23, hh)) : 8;
  const safeM = Number.isFinite(mm) ? Math.max(0, Math.min(59, mm)) : 0;
  return `${safeH.toString().padStart(2, '0')}:${safeM.toString().padStart(2, '0')}`;
}

export function parseTimeHHMM(rawTime: string): { hour: number; minute: number } {
  const normalized = normalizeTimeHHMM(rawTime);
  const [hStr, mStr] = normalized.split(':');
  return {
    hour: Number.parseInt(hStr, 10) || 0,
    minute: Number.parseInt(mStr, 10) || 0,
  };
}

export function parseLocalDate(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10) - 1;
  const day = Number.parseInt(match[3], 10);
  const parsed = new Date(year, month, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

export function formatShortIndonesianDate(dateStr: string): string {
  const parsed = parseLocalDate(dateStr);
  if (!parsed) return dateStr;

  const todayStr = getLocalDateString();
  if (dateStr === todayStr) return 'Hari Ini';

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (dateStr === getLocalDateString(tomorrow)) return 'Besok';

  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Agu',
    'Sep',
    'Okt',
    'Nov',
    'Des',
  ];
  return `${parsed.getDate()} ${months[parsed.getMonth()] ?? ''} ${parsed.getFullYear()}`;
}

function normalizeCategory(raw: string): HealthReminderCategory {
  const allowed: ReadonlyArray<HealthReminderCategory> = [
    'medication',
    'vitamin',
    'routine_check',
    'doctor_visit',
    'immunization',
    'other',
  ];
  return allowed.includes(raw as HealthReminderCategory)
    ? (raw as HealthReminderCategory)
    : 'other';
}

function normalizeFrequency(raw: string): HealthReminderFrequency {
  if (raw === 'daily' || raw === 'weekly' || raw === 'once') {
    return raw;
  }
  return 'once';
}

function extractJoinedMemberName(
  joined: DbHealthReminderRow['family_members']
): string | null {
  if (!joined) return null;
  if (Array.isArray(joined)) {
    const first = joined[0];
    return typeof first?.name === 'string' && first.name.trim()
      ? first.name.trim()
      : null;
  }
  return typeof joined.name === 'string' && joined.name.trim()
    ? joined.name.trim()
    : null;
}

function normalizeNotificationOffsets(
  raw: unknown
): ReminderNotificationOffsetKey[] {
  const allowed: ReadonlyArray<ReminderNotificationOffsetKey> = [
    'at_time',
    'before_15m',
    'before_30m',
    'before_1h',
    'h_minus_1',
    'h_minus_2',
    'h_minus_7',
    'custom',
  ];
  if (!Array.isArray(raw)) {
    return [...DEFAULT_NOTIFICATION_OFFSETS];
  }
  const unique = Array.from(
    new Set(
      raw.filter(
        (item): item is ReminderNotificationOffsetKey =>
          typeof item === 'string' &&
          allowed.includes(item as ReminderNotificationOffsetKey)
      )
    )
  );
  return unique.length > 0 ? unique : [...DEFAULT_NOTIFICATION_OFFSETS];
}

function clampHourValue(value: unknown, fallback = DEFAULT_DAY_BEFORE_HOUR): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(23, Math.floor(value)));
}

function clampMinuteValue(value: unknown, fallback = DEFAULT_DAY_BEFORE_MINUTE): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(59, Math.floor(value)));
}

function normalizeCustomOffsetMinutes(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.floor(value);
  if (rounded < 1 || rounded > 43200) return null;
  return rounded;
}

function mapDbRowToReminder(
  row: DbHealthReminderRow,
  fallbackUserId: string,
  cachedFallback?: HealthReminderItem
): HealthReminderItem {
  const memberName = extractJoinedMemberName(row.family_members) ?? 'Pribadi';

  const hasDbOffsets = Array.isArray(row.notification_offsets);
  const notificationOffsets = hasDbOffsets
    ? normalizeNotificationOffsets(row.notification_offsets)
    : cachedFallback?.notificationOffsets
      ? normalizeNotificationOffsets(cachedFallback.notificationOffsets)
      : [...DEFAULT_NOTIFICATION_OFFSETS];

  const dayBeforeHour =
    typeof row.day_before_hour === 'number'
      ? clampHourValue(row.day_before_hour)
      : cachedFallback?.dayBeforeHour ?? DEFAULT_DAY_BEFORE_HOUR;

  const dayBeforeMinute =
    typeof row.day_before_minute === 'number'
      ? clampMinuteValue(row.day_before_minute)
      : cachedFallback?.dayBeforeMinute ?? DEFAULT_DAY_BEFORE_MINUTE;

  const customOffsetMinutes =
    row.custom_offset_minutes !== undefined
      ? normalizeCustomOffsetMinutes(row.custom_offset_minutes)
      : cachedFallback?.customOffsetMinutes ?? null;

  return {
    id: row.id,
    userId: row.user_id || fallbackUserId,
    familyMemberId: row.family_member_id ?? null,
    familyMemberName: memberName,
    title: row.title,
    category: normalizeCategory(row.reminder_type),
    date: row.start_date || getLocalDateString(),
    time: normalizeTimeHHMM(row.reminder_time || '08:00'),
    frequency: normalizeFrequency(row.frequency),
    notes: row.notes ?? row.dosage ?? null,
    isActive: row.is_active !== false,
    isCompleted: row.is_completed === true,
    completedAt: row.completed_at ?? null,
    lastCompletedDate: row.last_completed_date ?? null,
    notificationOffsets,
    dayBeforeHour,
    dayBeforeMinute,
    customOffsetMinutes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function generateLocalId(): string {
  return `local-rem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function readCachedRemindersAsync(
  userId: string
): Promise<HealthReminderItem[]> {
  const raw = await readStorageAsync(getRemindersCacheKey(userId));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is HealthReminderItem =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as HealthReminderItem).id === 'string' &&
          typeof (item as HealthReminderItem).title === 'string'
      )
      .map((item) => ({
        ...item,
        notificationOffsets: normalizeNotificationOffsets(
          item.notificationOffsets
        ),
        dayBeforeHour: clampHourValue(item.dayBeforeHour),
        dayBeforeMinute: clampMinuteValue(item.dayBeforeMinute),
        customOffsetMinutes: normalizeCustomOffsetMinutes(
          item.customOffsetMinutes
        ),
      }));
  } catch {
    return [];
  }
}

async function writeCachedRemindersAsync(
  userId: string,
  items: readonly HealthReminderItem[]
): Promise<void> {
  await writeStorageAsync(getRemindersCacheKey(userId), JSON.stringify(items));
}

function isSchemaFallbackError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: string; message?: string };
  const code = errObj.code ?? '';
  const msg = (errObj.message ?? '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    code === '23514' ||
    code === '23502' ||
    msg.includes('does not exist') ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
}

/**
 * Menghitung status faktual pengingat (Mendatang / Selesai / Terlewat) berdasarkan waktu sekarang.
 */
export function computeHealthReminderStatus(
  item: HealthReminderItem,
  now: Date = new Date()
): HealthReminderStatus {
  const todayStr = getLocalDateString(now);
  const { hour, minute } = parseTimeHHMM(item.time);

  if (item.frequency === 'once') {
    if (item.isCompleted) return 'completed';

    const parsedDate = parseLocalDate(item.date);
    if (!parsedDate) return 'upcoming';

    const scheduledAt = new Date(
      parsedDate.getFullYear(),
      parsedDate.getMonth(),
      parsedDate.getDate(),
      hour,
      minute,
      0,
      0
    );
    return scheduledAt.getTime() < now.getTime() ? 'missed' : 'upcoming';
  }

  if (item.lastCompletedDate === todayStr) {
    return 'completed';
  }

  if (item.frequency === 'daily') {
    if (item.date > todayStr) {
      return 'upcoming';
    }
    const todayScheduled = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hour,
      minute,
      0,
      0
    );
    return todayScheduled.getTime() < now.getTime() ? 'missed' : 'upcoming';
  }

  // Weekly
  const anchorDate = parseLocalDate(item.date);
  if (!anchorDate || item.date > todayStr) {
    return 'upcoming';
  }
  if (anchorDate.getDay() === now.getDay()) {
    const todayScheduled = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hour,
      minute,
      0,
      0
    );
    return todayScheduled.getTime() < now.getTime() ? 'missed' : 'upcoming';
  }
  return 'upcoming';
}

export function getHealthReminderSummary(
  items: readonly HealthReminderItem[],
  now: Date = new Date()
): HealthReminderSummary {
  let upcoming = 0;
  let completed = 0;
  let missed = 0;

  for (const item of items) {
    const status = computeHealthReminderStatus(item, now);
    if (status === 'upcoming') upcoming += 1;
    else if (status === 'completed') completed += 1;
    else missed += 1;
  }

  return {
    total: items.length,
    upcoming,
    completed,
    missed,
  };
}

/**
 * Mengembalikan jadwal yang relevan untuk hari ini (maksimal `limit`, diurutkan dari yang terdekat).
 */
export function getTodayUpcomingReminders(
  items: readonly HealthReminderItem[],
  limit = 2,
  now: Date = new Date()
): Array<{ item: HealthReminderItem; status: HealthReminderStatus }> {
  const todayStr = getLocalDateString(now);

  const todayRelevant = items.filter((item) => {
    if (!item.isActive) return false;
    if (item.frequency === 'daily') {
      return item.date <= todayStr;
    }
    if (item.frequency === 'weekly') {
      const anchor = parseLocalDate(item.date);
      return Boolean(anchor && item.date <= todayStr && anchor.getDay() === now.getDay());
    }
    return item.date === todayStr;
  });

  const enriched = todayRelevant.map((item) => ({
    item,
    status: computeHealthReminderStatus(item, now),
  }));

  const statusPriority: Record<HealthReminderStatus, number> = {
    upcoming: 0,
    missed: 1,
    completed: 2,
  };

  enriched.sort((a, b) => {
    const prioDiff = statusPriority[a.status] - statusPriority[b.status];
    if (prioDiff !== 0) return prioDiff;
    return a.item.time.localeCompare(b.item.time);
  });

  return enriched.slice(0, limit);
}

/**
 * Memeriksa apakah masih ada pengingat aktif hari ini yang belum diselesaikan (untuk Evening Reminder).
 */
export function hasUnfinishedRemindersToday(
  items: readonly HealthReminderItem[],
  now: Date = new Date()
): boolean {
  const todayList = getTodayUpcomingReminders(items, 50, now);
  return todayList.some(
    ({ status }) => status === 'upcoming' || status === 'missed'
  );
}

/**
 * Memeriksa apakah suatu pengingat muncul pada tanggal lokal tertentu (YYYY-MM-DD)
 * untuk tampilan Kalender Kesehatan (mendukung sekali, harian, dan mingguan).
 */
export function doesReminderOccurOnDate(
  item: HealthReminderItem,
  dateStr: string
): boolean {
  const target = parseLocalDate(dateStr);
  const start = parseLocalDate(item.date);
  if (!target || !start) return false;

  if (item.frequency === 'once') {
    return item.date === dateStr;
  }

  if (dateStr < item.date) {
    return false;
  }

  if (item.frequency === 'daily') {
    return true;
  }

  // Weekly: hari dalam pekan cocok sejak start_date
  return start.getDay() === target.getDay();
}

/**
 * Menghitung status pengingat pada konteks tanggal kalender tertentu.
 */
export function computeReminderStatusForDate(
  item: HealthReminderItem,
  dateStr: string,
  now: Date = new Date()
): HealthReminderStatus {
  const todayStr = getLocalDateString(now);

  if (dateStr === todayStr) {
    return computeHealthReminderStatus(item, now);
  }

  if (item.frequency === 'once') {
    if (item.isCompleted) return 'completed';
    return dateStr < todayStr ? 'missed' : 'upcoming';
  }

  if (item.lastCompletedDate === dateStr) {
    return 'completed';
  }

  return dateStr < todayStr ? 'missed' : 'upcoming';
}

export async function getUserHealthReminders(
  userId: string
): Promise<HealthReminderItem[]> {
  if (!userId.trim()) return [];

  const cachedList = await readCachedRemindersAsync(userId);
  const cachedById = new Map(cachedList.map((item) => [item.id, item]));

  try {
    const { data, error } = await supabase
      .from('health_reminders')
      .select('*, family_members(name)')
      .order('start_date', { ascending: true })
      .order('reminder_time', { ascending: true });

    if (error) {
      if (isSchemaFallbackError(error)) {
        return cachedList;
      }
      throw error;
    }

    const mapped = ((data as DbHealthReminderRow[] | null) ?? []).map((row) =>
      mapDbRowToReminder(row, userId, cachedById.get(row.id))
    );
    await writeCachedRemindersAsync(userId, mapped);
    return mapped;
  } catch {
    return cachedList;
  }
}

export async function createHealthReminder(
  userId: string,
  input: CreateHealthReminderInput
): Promise<HealthReminderItem> {
  if (!userId.trim()) {
    throw new Error('Sesi pengguna tidak ditemukan.');
  }
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error('Nama pengingat wajib diisi.');
  }

  const normalizedTime = normalizeTimeHHMM(input.time);
  const cleanDate = parseLocalDate(input.date) ? input.date : getLocalDateString();
  const cleanNotes = input.notes?.trim() ? input.notes.trim() : null;
  const offsets = normalizeNotificationOffsets(input.notificationOffsets);
  const dayBeforeHour = clampHourValue(input.dayBeforeHour);
  const dayBeforeMinute = clampMinuteValue(input.dayBeforeMinute);
  const customOffsetMinutes = offsets.includes('custom')
    ? normalizeCustomOffsetMinutes(input.customOffsetMinutes)
    : null;
  const nowIso = new Date().toISOString();

  const basePayload = {
    user_id: userId,
    family_member_id: input.familyMemberId || null,
    title: cleanTitle,
    reminder_type: input.category,
    frequency: input.frequency,
    start_date: cleanDate,
    reminder_time: `${normalizedTime}:00`,
    notes: cleanNotes,
    is_active: input.isActive !== false,
    is_completed: false,
    completed_at: null,
    last_completed_date: null,
  };

  const extendedPayload = {
    ...basePayload,
    notification_offsets: offsets,
    day_before_hour: dayBeforeHour,
    day_before_minute: dayBeforeMinute,
    custom_offset_minutes: customOffsetMinutes,
  };

  const buildLocalFallback = (): HealthReminderItem => ({
    id: generateLocalId(),
    userId,
    familyMemberId: input.familyMemberId || null,
    familyMemberName: input.familyMemberName || 'Pribadi',
    title: cleanTitle,
    category: input.category,
    date: cleanDate,
    time: normalizedTime,
    frequency: input.frequency,
    notes: cleanNotes,
    isActive: input.isActive !== false,
    isCompleted: false,
    completedAt: null,
    lastCompletedDate: null,
    notificationOffsets: offsets,
    dayBeforeHour,
    dayBeforeMinute,
    customOffsetMinutes,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  try {
    let insertRes = await supabase
      .from('health_reminders')
      .insert([extendedPayload])
      .select('*, family_members(name)')
      .single();

    // Bila kolom migration 08 belum tersedia, coba simpan kolom dasar migration 07 + pertahankan offset di cache lokal
    if (insertRes.error && isSchemaFallbackError(insertRes.error)) {
      insertRes = await supabase
        .from('health_reminders')
        .insert([basePayload])
        .select('*, family_members(name)')
        .single();
    }

    if (insertRes.error) {
      if (!isSchemaFallbackError(insertRes.error)) {
        throw new Error(
          insertRes.error.message || 'Gagal menyimpan pengingat ke server.'
        );
      }

      const localItem = buildLocalFallback();
      const existing = await readCachedRemindersAsync(userId);
      await writeCachedRemindersAsync(userId, [localItem, ...existing]);
      notifyHealthReminderSubscribers();
      return localItem;
    }

    const created = mapDbRowToReminder(
      insertRes.data as DbHealthReminderRow,
      userId
    );
    created.notificationOffsets = offsets;
    created.dayBeforeHour = dayBeforeHour;
    created.dayBeforeMinute = dayBeforeMinute;
    created.customOffsetMinutes = customOffsetMinutes;
    if (!created.familyMemberName || created.familyMemberName === 'Pribadi') {
      created.familyMemberName = input.familyMemberName || 'Pribadi';
    }
    const existing = await readCachedRemindersAsync(userId);
    await writeCachedRemindersAsync(userId, [
      created,
      ...existing.filter((item) => item.id !== created.id),
    ]);
    notifyHealthReminderSubscribers();
    return created;
  } catch (err: unknown) {
    if (isSchemaFallbackError(err)) {
      const localItem = buildLocalFallback();
      const existing = await readCachedRemindersAsync(userId);
      await writeCachedRemindersAsync(userId, [localItem, ...existing]);
      notifyHealthReminderSubscribers();
      return localItem;
    }
    throw err;
  }
}

export async function updateHealthReminder(
  userId: string,
  id: string,
  input: UpdateHealthReminderInput
): Promise<HealthReminderItem> {
  if (!userId.trim()) {
    throw new Error('Sesi pengguna tidak ditemukan.');
  }

  const cached = await readCachedRemindersAsync(userId);
  const current = cached.find((item) => item.id === id);

  const nextTitle =
    input.title !== undefined ? input.title.trim() : current?.title ?? '';
  if (!nextTitle) {
    throw new Error('Nama pengingat wajib diisi.');
  }

  const nextDate =
    input.date !== undefined && parseLocalDate(input.date)
      ? input.date
      : current?.date ?? getLocalDateString();
  const nextTime =
    input.time !== undefined
      ? normalizeTimeHHMM(input.time)
      : current?.time ?? '08:00';
  const nextNotes =
    input.notes !== undefined
      ? input.notes?.trim() || null
      : current?.notes ?? null;
  const nextCategory = input.category ?? current?.category ?? 'other';
  const nextFrequency = input.frequency ?? current?.frequency ?? 'once';
  const nextMemberId =
    input.familyMemberId !== undefined
      ? input.familyMemberId
      : current?.familyMemberId ?? null;
  const nextMemberName =
    input.familyMemberName !== undefined
      ? input.familyMemberName
      : current?.familyMemberName ?? 'Pribadi';
  const nextActive =
    input.isActive !== undefined ? input.isActive : current?.isActive ?? true;
  const nextOffsets =
    input.notificationOffsets !== undefined
      ? normalizeNotificationOffsets(input.notificationOffsets)
      : current?.notificationOffsets ?? [...DEFAULT_NOTIFICATION_OFFSETS];
  const nextDayBeforeHour =
    input.dayBeforeHour !== undefined
      ? clampHourValue(input.dayBeforeHour)
      : current?.dayBeforeHour ?? DEFAULT_DAY_BEFORE_HOUR;
  const nextDayBeforeMinute =
    input.dayBeforeMinute !== undefined
      ? clampMinuteValue(input.dayBeforeMinute)
      : current?.dayBeforeMinute ?? DEFAULT_DAY_BEFORE_MINUTE;
  const nextCustomOffsetMinutes = nextOffsets.includes('custom')
    ? input.customOffsetMinutes !== undefined
      ? normalizeCustomOffsetMinutes(input.customOffsetMinutes)
      : current?.customOffsetMinutes ?? null
    : null;

  const nowIso = new Date().toISOString();

  if (!id.startsWith('local-rem-')) {
    try {
      const baseUpdate = {
        title: nextTitle,
        family_member_id: nextMemberId,
        reminder_type: nextCategory,
        frequency: nextFrequency,
        start_date: nextDate,
        reminder_time: `${nextTime}:00`,
        notes: nextNotes,
        is_active: nextActive,
        updated_at: nowIso,
      };

      const extendedUpdate = {
        ...baseUpdate,
        notification_offsets: nextOffsets,
        day_before_hour: nextDayBeforeHour,
        day_before_minute: nextDayBeforeMinute,
        custom_offset_minutes: nextCustomOffsetMinutes,
      };

      let updateRes = await supabase
        .from('health_reminders')
        .update(extendedUpdate)
        .eq('id', id)
        .select('*, family_members(name)')
        .single();

      if (updateRes.error && isSchemaFallbackError(updateRes.error)) {
        updateRes = await supabase
          .from('health_reminders')
          .update(baseUpdate)
          .eq('id', id)
          .select('*, family_members(name)')
          .single();
      }

      if (!updateRes.error && updateRes.data) {
        const updated = mapDbRowToReminder(
          updateRes.data as DbHealthReminderRow,
          userId
        );
        updated.familyMemberName = nextMemberName;
        updated.notificationOffsets = nextOffsets;
        updated.dayBeforeHour = nextDayBeforeHour;
        updated.dayBeforeMinute = nextDayBeforeMinute;
        updated.customOffsetMinutes = nextCustomOffsetMinutes;
        const nextList = cached.map((item) => (item.id === id ? updated : item));
        await writeCachedRemindersAsync(userId, nextList);
        notifyHealthReminderSubscribers();
        return updated;
      }

      if (updateRes.error && !isSchemaFallbackError(updateRes.error)) {
        throw new Error(
          updateRes.error.message || 'Gagal memperbarui pengingat.'
        );
      }
    } catch (err: unknown) {
      if (!isSchemaFallbackError(err)) {
        throw err;
      }
    }
  }

  const updatedLocal: HealthReminderItem = {
    id,
    userId,
    familyMemberId: nextMemberId,
    familyMemberName: nextMemberName,
    title: nextTitle,
    category: nextCategory,
    date: nextDate,
    time: nextTime,
    frequency: nextFrequency,
    notes: nextNotes,
    isActive: nextActive,
    isCompleted: current?.isCompleted ?? false,
    completedAt: current?.completedAt ?? null,
    lastCompletedDate: current?.lastCompletedDate ?? null,
    notificationOffsets: nextOffsets,
    dayBeforeHour: nextDayBeforeHour,
    dayBeforeMinute: nextDayBeforeMinute,
    customOffsetMinutes: nextCustomOffsetMinutes,
    createdAt: current?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const nextList = cached.some((item) => item.id === id)
    ? cached.map((item) => (item.id === id ? updatedLocal : item))
    : [updatedLocal, ...cached];
  await writeCachedRemindersAsync(userId, nextList);
  notifyHealthReminderSubscribers();
  return updatedLocal;
}

export async function toggleHealthReminderCompleted(
  userId: string,
  item: HealthReminderItem
): Promise<HealthReminderItem> {
  const todayStr = getLocalDateString();
  const currentlyCompleted = computeHealthReminderStatus(item) === 'completed';
  const nextCompleted = !currentlyCompleted;
  const nowIso = new Date().toISOString();

  const nextLastCompletedDate = nextCompleted ? todayStr : null;
  const nextCompletedAt = nextCompleted ? nowIso : null;
  const nextIsCompleted = item.frequency === 'once' ? nextCompleted : false;

  if (!item.id.startsWith('local-rem-')) {
    try {
      const { error } = await supabase
        .from('health_reminders')
        .update({
          is_completed: nextIsCompleted,
          completed_at: nextCompletedAt,
          last_completed_date: nextLastCompletedDate,
          updated_at: nowIso,
        })
        .eq('id', item.id);

      if (error && !isSchemaFallbackError(error)) {
        throw new Error(error.message || 'Gagal memperbarui status selesai.');
      }
    } catch (err: unknown) {
      if (!isSchemaFallbackError(err)) {
        throw err;
      }
    }
  }

  const updated: HealthReminderItem = {
    ...item,
    isCompleted: nextIsCompleted,
    completedAt: nextCompletedAt,
    lastCompletedDate: nextLastCompletedDate,
    updatedAt: nowIso,
  };

  const cached = await readCachedRemindersAsync(userId);
  const nextList = cached.some((r) => r.id === item.id)
    ? cached.map((r) => (r.id === item.id ? updated : r))
    : [updated, ...cached];
  await writeCachedRemindersAsync(userId, nextList);
  notifyHealthReminderSubscribers();
  return updated;
}

export async function deleteHealthReminder(
  userId: string,
  id: string
): Promise<void> {
  if (!id.startsWith('local-rem-')) {
    try {
      const { error } = await supabase
        .from('health_reminders')
        .delete()
        .eq('id', id);

      if (error && !isSchemaFallbackError(error)) {
        throw new Error(error.message || 'Gagal menghapus pengingat.');
      }
    } catch (err: unknown) {
      if (!isSchemaFallbackError(err)) {
        throw err;
      }
    }
  }

  const cached = await readCachedRemindersAsync(userId);
  await writeCachedRemindersAsync(
    userId,
    cached.filter((item) => item.id !== id)
  );
  notifyHealthReminderSubscribers();
}

// =============================================================================
// PREFERENSI CAREFAM SMART DAILY REMINDER & CHECK-IN HARIAN (PER AKUN)
// =============================================================================

function mapDbPrefsToClient(
  row: DbNotificationPrefsRow
): UserNotificationPreferences {
  return {
    morningCheckinEnabled: row.morning_checkin_enabled,
    morningCheckinHour: row.morning_checkin_hour,
    morningCheckinMinute: row.morning_checkin_minute,
    dailyCheckEnabled: row.daily_check_enabled,
    dailyCheckHour: row.daily_check_hour,
    dailyCheckMinute: row.daily_check_minute,
    eveningReminderEnabled: row.evening_reminder_enabled,
    eveningReminderHour: row.evening_reminder_hour,
    eveningReminderMinute: row.evening_reminder_minute,
    weeklyCheckinEnabled: row.weekly_checkin_enabled,
    weeklyCheckinWeekday: row.weekly_checkin_weekday,
    weeklyCheckinHour: row.weekly_checkin_hour,
    weeklyCheckinMinute: row.weekly_checkin_minute,
    educationUpdatesEnabled: row.education_updates_enabled,
    medicalRecordUpdatesEnabled: row.medical_record_updates_enabled,
    lastCheckinDate: row.last_checkin_date,
    sosNotificationsConsent: row.sos_notifications_consent === true,
    updatedAt: row.updated_at,
  };
}

async function readCachedPreferencesAsync(
  userId: string
): Promise<UserNotificationPreferences | null> {
  const raw = await readStorageAsync(getPrefsCacheKey(userId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<UserNotificationPreferences>;
    return {
      ...DEFAULT_USER_NOTIFICATION_PREFERENCES,
      ...parsed,
    };
  } catch {
    return null;
  }
}

export async function loadUserNotificationPreferences(
  userId: string
): Promise<UserNotificationPreferences> {
  if (!userId.trim()) {
    return { ...DEFAULT_USER_NOTIFICATION_PREFERENCES };
  }

  try {
    const { data, error } = await supabase
      .from('user_notification_preferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (!error && data) {
      const mapped = mapDbPrefsToClient(data as DbNotificationPrefsRow);
      await writeStorageAsync(getPrefsCacheKey(userId), JSON.stringify(mapped));
      return mapped;
    }
  } catch {
    // Fallback ke cache lokal
  }

  const cached = await readCachedPreferencesAsync(userId);
  return cached ?? { ...DEFAULT_USER_NOTIFICATION_PREFERENCES };
}

export async function saveUserNotificationPreferences(
  userId: string,
  prefs: UserNotificationPreferences
): Promise<UserNotificationPreferences> {
  const updated: UserNotificationPreferences = {
    ...prefs,
    updatedAt: new Date().toISOString(),
  };

  await writeStorageAsync(getPrefsCacheKey(userId), JSON.stringify(updated));

  if (userId.trim()) {
    try {
      await supabase.from('user_notification_preferences').upsert(
        {
          user_id: userId,
          morning_checkin_enabled: updated.morningCheckinEnabled,
          morning_checkin_hour: updated.morningCheckinHour,
          morning_checkin_minute: updated.morningCheckinMinute,
          daily_check_enabled: updated.dailyCheckEnabled,
          daily_check_hour: updated.dailyCheckHour,
          daily_check_minute: updated.dailyCheckMinute,
          evening_reminder_enabled: updated.eveningReminderEnabled,
          evening_reminder_hour: updated.eveningReminderHour,
          evening_reminder_minute: updated.eveningReminderMinute,
          weekly_checkin_enabled: updated.weeklyCheckinEnabled,
          weekly_checkin_weekday: updated.weeklyCheckinWeekday,
          weekly_checkin_hour: updated.weeklyCheckinHour,
          weekly_checkin_minute: updated.weeklyCheckinMinute,
          education_updates_enabled: updated.educationUpdatesEnabled,
          medical_record_updates_enabled: updated.medicalRecordUpdatesEnabled,
          last_checkin_date: updated.lastCheckinDate,
          updated_at: updated.updatedAt,
        },
        { onConflict: 'user_id' }
      );
    } catch {
      // Cache lokal tetap tersimpan bila tabel belum dibuat di Supabase
    }
  }

  return updated;
}

export async function recordDailyHealthCheckin(
  userId: string
): Promise<UserNotificationPreferences> {
  const current = await loadUserNotificationPreferences(userId);
  const todayStr = getLocalDateString();
  if (current.lastCheckinDate === todayStr) {
    return current;
  }
  return saveUserNotificationPreferences(userId, {
    ...current,
    lastCheckinDate: todayStr,
  });
}
