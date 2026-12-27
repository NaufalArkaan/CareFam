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
  HealthReminderCompletion,
  HealthReminderFrequency,
  HealthReminderItem,
  HealthReminderRecipient,
  HealthReminderRecipientMode,
  HealthReminderScope,
  HealthReminderStatus,
  HealthReminderSummary,
  ReminderNotificationOffsetKey,
  UpdateHealthReminderInput,
  UserNotificationPreferences,
} from '../types/healthReminder';

const REMINDERS_STORAGE_PREFIX = 'carefam_health_reminders_v2_';
const PREFS_STORAGE_PREFIX = 'carefam_notif_prefs_v1_';

interface DbReminderRecipientRow {
  recipient_user_id: string;
  recipient_member_id: string | null;
}

interface DbReminderCompletionRow {
  user_id: string;
  occurrence_date: string;
  is_completed: boolean;
  completed_at: string | null;
}

interface DbHealthReminderRow {
  id: string;
  user_id?: string | null;
  family_id?: string | null;
  family_member_id: string | null;
  scope?: string | null;
  recipient_mode?: string | null;
  subject_member_name?: string | null;
  creator_name?: string | null;
  timezone?: string | null;
  schedule_version?: number | null;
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
  health_reminder_recipients?: DbReminderRecipientRow[] | null;
  health_reminder_completions?: DbReminderCompletionRow[] | null;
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
  family_reminders_enabled?: boolean | null;
  last_checkin_date: string | null;
  sos_notifications_consent?: boolean | null;
  updated_at: string | null;
}

export interface HealthRemindersFetchResult {
  items: HealthReminderItem[];
  /** Bernilai true HANYA bila hasil berasal langsung dari query Supabase yang sukses */
  isAuthoritative: boolean;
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

export function getDeviceTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof tz === 'string' && tz.trim().length > 0 && tz.length <= 64) {
      return tz.trim();
    }
  } catch {
    // Fallback aman bila Intl tidak menyediakan IANA timezone
  }
  return 'Asia/Jakarta';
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

function normalizeScope(raw: unknown): HealthReminderScope {
  return raw === 'family' ? 'family' : 'personal';
}

function normalizeRecipientMode(
  raw: unknown,
  scope: HealthReminderScope
): HealthReminderRecipientMode {
  if (scope === 'personal') return 'self';
  if (raw === 'all' || raw === 'selected') return raw;
  return 'selected';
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
  viewerUserId: string,
  cachedFallback?: HealthReminderItem
): HealthReminderItem {
  const scope = normalizeScope(row.scope);
  const recipientMode = normalizeRecipientMode(row.recipient_mode, scope);
  const creatorUserId = row.user_id || viewerUserId;
  const isCreatedByMe = creatorUserId === viewerUserId;

  const recipients: HealthReminderRecipient[] = Array.isArray(
    row.health_reminder_recipients
  )
    ? row.health_reminder_recipients
        .filter((r) => typeof r?.recipient_user_id === 'string')
        .map((r) => ({
          recipientUserId: r.recipient_user_id,
          recipientMemberId: r.recipient_member_id ?? null,
        }))
    : cachedFallback?.recipients ?? [];

  const completions: HealthReminderCompletion[] = Array.isArray(
    row.health_reminder_completions
  )
    ? row.health_reminder_completions
        .filter((c) => typeof c?.user_id === 'string' && typeof c?.occurrence_date === 'string')
        .map((c) => ({
          userId: c.user_id,
          occurrenceDate: c.occurrence_date,
          isCompleted: c.is_completed === true,
          completedAt: c.completed_at ?? null,
        }))
    : cachedFallback?.completions ?? [];

  const isAssignedToMe =
    scope === 'personal'
      ? isCreatedByMe
      : recipientMode === 'all'
        ? true
        : recipients.some((r) => r.recipientUserId === viewerUserId);

  const frequency = normalizeFrequency(row.frequency);
  const startDate = row.start_date || getLocalDateString();

  // Hitung status penyelesaian efektif bagi pengguna yang sedang melihat
  let effectiveIsCompleted = row.is_completed === true;
  let effectiveCompletedAt = row.completed_at ?? null;
  let effectiveLastCompletedDate = row.last_completed_date ?? null;

  if (scope === 'family') {
    const myDoneCompletions = completions
      .filter((c) => c.userId === viewerUserId && c.isCompleted)
      .sort((a, b) => b.occurrenceDate.localeCompare(a.occurrenceDate));

    if (frequency === 'once') {
      const matchOnce = myDoneCompletions.find(
        (c) => c.occurrenceDate === startDate
      );
      effectiveIsCompleted = Boolean(matchOnce);
      effectiveCompletedAt = matchOnce?.completedAt ?? null;
      effectiveLastCompletedDate = matchOnce?.occurrenceDate ?? null;
    } else {
      const latest = myDoneCompletions[0] ?? null;
      effectiveIsCompleted = false;
      effectiveCompletedAt = latest?.completedAt ?? null;
      effectiveLastCompletedDate = latest?.occurrenceDate ?? null;
    }
  }

  const subjectName =
    extractJoinedMemberName(row.family_members) ??
    (row.subject_member_name && row.subject_member_name.trim()
      ? row.subject_member_name.trim()
      : null) ??
    (scope === 'family' ? 'Keluarga' : 'Pribadi');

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
    userId: creatorUserId,
    viewerUserId,
    scope,
    recipientMode,
    familyId: scope === 'family' ? (row.family_id ?? null) : null,
    familyMemberId: row.family_member_id ?? null,
    familyMemberName: subjectName,
    creatorName:
      row.creator_name && row.creator_name.trim()
        ? row.creator_name.trim()
        : cachedFallback?.creatorName ?? null,
    timezone:
      row.timezone && row.timezone.trim()
        ? row.timezone.trim()
        : getDeviceTimezone(),
    scheduleVersion:
      typeof row.schedule_version === 'number' && row.schedule_version >= 1
        ? row.schedule_version
        : 1,
    recipients,
    completions,
    isCreatedByMe,
    isAssignedToMe,
    canEdit: isCreatedByMe,
    canDelete: isCreatedByMe,
    canComplete: isCreatedByMe || isAssignedToMe,
    title: row.title,
    category: normalizeCategory(row.reminder_type),
    date: startDate,
    time: normalizeTimeHHMM(row.reminder_time || '08:00'),
    frequency,
    notes: row.notes ?? row.dosage ?? null,
    isActive: row.is_active !== false,
    isCompleted: effectiveIsCompleted,
    completedAt: effectiveCompletedAt,
    lastCompletedDate: effectiveLastCompletedDate,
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
      .map((item) => {
        const scope = normalizeScope(item.scope);
        const recipientMode = normalizeRecipientMode(item.recipientMode, scope);
        const isCreatedByMe = item.userId === userId;
        const recipients = Array.isArray(item.recipients) ? item.recipients : [];
        const isAssignedToMe =
          scope === 'personal'
            ? isCreatedByMe
            : recipientMode === 'all'
              ? true
              : recipients.some((r) => r.recipientUserId === userId);
        return {
          ...item,
          viewerUserId: userId,
          scope,
          recipientMode,
          familyId: scope === 'family' ? (item.familyId ?? null) : null,
          creatorName: item.creatorName ?? null,
          timezone: item.timezone || getDeviceTimezone(),
          scheduleVersion: item.scheduleVersion || 1,
          recipients,
          completions: Array.isArray(item.completions) ? item.completions : [],
          isCreatedByMe,
          isAssignedToMe,
          canEdit: isCreatedByMe,
          canDelete: isCreatedByMe,
          canComplete: isCreatedByMe || isAssignedToMe,
          notificationOffsets: normalizeNotificationOffsets(
            item.notificationOffsets
          ),
          dayBeforeHour: clampHourValue(item.dayBeforeHour),
          dayBeforeMinute: clampMinuteValue(item.dayBeforeMinute),
          customOffsetMinutes: normalizeCustomOffsetMinutes(
            item.customOffsetMinutes
          ),
        };
      });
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
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST200' ||
    code === 'PGRST202' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('could not find a relationship')
  );
}

/**
 * Memicu Edge Function `send-health-reminder-push` secara aman untuk event perubahan
 * pengingat keluarga (created / updated / cancelled). Tidak pernah melempar crash fatal
 * agar penyimpanan utama tetap lancar walau push sementara terkendala.
 */
async function notifyFamilyReminderChangeAsync(params: {
  reminderId: string;
  eventType: 'reminder_created' | 'reminder_updated' | 'reminder_cancelled';
  previousRecipientUserIds?: string[];
}): Promise<void> {
  try {
    await supabase.functions.invoke('send-health-reminder-push', {
      body: {
        action: 'notify_change',
        reminderId: params.reminderId,
        eventType: params.eventType,
        previousRecipientUserIds: params.previousRecipientUserIds ?? [],
      },
    });
  } catch {
    // Non-blocking: Edge Function mungkin belum di-deploy selama masa transisi
  }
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
 * Memeriksa apakah masih ada pengingat aktif hari ini milik/ditujukan ke pengguna yang belum selesai.
 */
export function hasUnfinishedRemindersToday(
  items: readonly HealthReminderItem[],
  now: Date = new Date()
): boolean {
  const relevantForMe = items.filter(
    (item) => item.scope === 'personal' || item.isAssignedToMe
  );
  const todayList = getTodayUpcomingReminders(relevantForMe, 50, now);
  return todayList.some(
    ({ status }) => status === 'upcoming' || status === 'missed'
  );
}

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

  return start.getDay() === target.getDay();
}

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

  const viewerId = item.viewerUserId || item.userId;
  const completedOnDate =
    item.lastCompletedDate === dateStr ||
    item.completions.some(
      (c) => c.userId === viewerId && c.occurrenceDate === dateStr && c.isCompleted
    );

  if (completedOnDate) {
    return 'completed';
  }

  return dateStr < todayStr ? 'missed' : 'upcoming';
}

const REMINDER_SELECT_V2 =
  '*, family_members(name), health_reminder_recipients(recipient_user_id, recipient_member_id), health_reminder_completions(user_id, occurrence_date, is_completed, completed_at)';
const REMINDER_SELECT_LEGACY = '*, family_members(name)';

/**
 * Mengambil seluruh pengingat yang sah bagi pengguna beserta penanda `isAuthoritative`
 * agar pembersihan orphan local notification HANYA berjalan bila query server sukses.
 */
export async function getUserHealthRemindersWithMeta(
  userId: string
): Promise<HealthRemindersFetchResult> {
  if (!userId.trim()) {
    return { items: [], isAuthoritative: false };
  }

  const cachedList = await readCachedRemindersAsync(userId);
  const cachedById = new Map(cachedList.map((item) => [item.id, item]));

  try {
    let queryRes = await supabase
      .from('health_reminders')
      .select(REMINDER_SELECT_V2)
      .order('start_date', { ascending: true })
      .order('reminder_time', { ascending: true });

    // Kompatibilitas transisi bila Migration 20 belum dijalankan di Supabase
    if (queryRes.error && isSchemaFallbackError(queryRes.error)) {
      queryRes = await supabase
        .from('health_reminders')
        .select(REMINDER_SELECT_LEGACY)
        .eq('user_id', userId)
        .order('start_date', { ascending: true })
        .order('reminder_time', { ascending: true });
    }

    if (queryRes.error) {
      return { items: cachedList, isAuthoritative: false };
    }

    const mapped = ((queryRes.data as DbHealthReminderRow[] | null) ?? []).map(
      (row) => mapDbRowToReminder(row, userId, cachedById.get(row.id))
    );
    await writeCachedRemindersAsync(userId, mapped);
    return { items: mapped, isAuthoritative: true };
  } catch {
    return { items: cachedList, isAuthoritative: false };
  }
}

export async function getUserHealthReminders(
  userId: string
): Promise<HealthReminderItem[]> {
  const res = await getUserHealthRemindersWithMeta(userId);
  return res.items;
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

  const scope: HealthReminderScope = input.scope === 'family' ? 'family' : 'personal';
  const recipientMode: HealthReminderRecipientMode =
    scope === 'family'
      ? input.recipientMode === 'all'
        ? 'all'
        : 'selected'
      : 'self';
  const familyId = scope === 'family' ? (input.familyId?.trim() || null) : null;

  const uniqueRecipientUserIds =
    scope === 'family' && recipientMode === 'selected'
      ? Array.from(
          new Set(
            (input.recipientUserIds ?? [])
              .map((id) => id.trim())
              .filter(Boolean)
          )
        )
      : [];

  if (scope === 'family' && !familyId) {
    throw new Error(
      'Pengingat keluarga memerlukan grup keluarga aktif. Gabung atau buat grup keluarga terlebih dahulu.'
    );
  }
  if (scope === 'family' && recipientMode === 'selected' && uniqueRecipientUserIds.length === 0) {
    throw new Error(
      'Pilih minimal satu anggota keluarga penerima untuk pengingat ini.'
    );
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
  const timezone = input.timezone?.trim() || getDeviceTimezone();
  const subjectName = input.familyMemberName?.trim() || (scope === 'family' ? 'Keluarga' : 'Pribadi');
  const nowIso = new Date().toISOString();

  const legacyBasePayload = {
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

  const migration08Payload = {
    ...legacyBasePayload,
    notification_offsets: offsets,
    day_before_hour: dayBeforeHour,
    day_before_minute: dayBeforeMinute,
    custom_offset_minutes: customOffsetMinutes,
  };

  const v2Payload = {
    ...migration08Payload,
    scope,
    recipient_mode: recipientMode,
    family_id: familyId,
    subject_member_name: subjectName.slice(0, 120),
    timezone,
  };

  const buildLocalFallback = (): HealthReminderItem => ({
    id: generateLocalId(),
    userId,
    viewerUserId: userId,
    scope: 'personal',
    recipientMode: 'self',
    familyId: null,
    familyMemberId: input.familyMemberId || null,
    familyMemberName: subjectName,
    creatorName: null,
    timezone,
    scheduleVersion: 1,
    recipients: [],
    completions: [],
    isCreatedByMe: true,
    isAssignedToMe: true,
    canEdit: true,
    canDelete: true,
    canComplete: true,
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
      .insert([v2Payload])
      .select(REMINDER_SELECT_V2)
      .single();

    if (insertRes.error && isSchemaFallbackError(insertRes.error)) {
      if (scope === 'family') {
        throw new Error(
          'Fitur pengingat keluarga memerlukan Migration 20 pada database Supabase terlebih dahulu.'
        );
      }

      insertRes = await supabase
        .from('health_reminders')
        .insert([migration08Payload])
        .select(REMINDER_SELECT_LEGACY)
        .single();

      if (insertRes.error && isSchemaFallbackError(insertRes.error)) {
        insertRes = await supabase
          .from('health_reminders')
          .insert([legacyBasePayload])
          .select(REMINDER_SELECT_LEGACY)
          .single();
      }
    }

    if (insertRes.error) {
      if (scope === 'personal' && isSchemaFallbackError(insertRes.error)) {
        const localItem = buildLocalFallback();
        const existing = await readCachedRemindersAsync(userId);
        await writeCachedRemindersAsync(userId, [localItem, ...existing]);
        notifyHealthReminderSubscribers();
        return localItem;
      }
      throw new Error(
        insertRes.error.message || 'Gagal menyimpan pengingat ke server.'
      );
    }

    const insertedId = (insertRes.data as DbHealthReminderRow).id;

    // Simpan daftar penerima eksplisit untuk scope = 'family' & recipientMode = 'selected'
    let savedRecipients: HealthReminderRecipient[] = [];
    if (scope === 'family' && recipientMode === 'selected') {
      const recipientRows = uniqueRecipientUserIds.map((rUid) => ({
        reminder_id: insertedId,
        recipient_user_id: rUid,
        recipient_member_id: input.recipientMemberIdByUserId?.[rUid] ?? null,
      }));

      const { error: recErr } = await supabase
        .from('health_reminder_recipients')
        .insert(recipientRows);

      if (recErr) {
        // Rollback baris pengingat agar tidak meninggalkan pengingat keluarga tanpa penerima
        await supabase.from('health_reminders').delete().eq('id', insertedId);
        throw new Error(
          recErr.message || 'Gagal menyimpan daftar penerima pengingat keluarga.'
        );
      }

      savedRecipients = recipientRows.map((r) => ({
        recipientUserId: r.recipient_user_id,
        recipientMemberId: r.recipient_member_id,
      }));
    }

    const created = mapDbRowToReminder(
      {
        ...(insertRes.data as DbHealthReminderRow),
        health_reminder_recipients: savedRecipients.map((r) => ({
          recipient_user_id: r.recipientUserId,
          recipient_member_id: r.recipientMemberId,
        })),
      },
      userId
    );
    created.notificationOffsets = offsets;
    created.dayBeforeHour = dayBeforeHour;
    created.dayBeforeMinute = dayBeforeMinute;
    created.customOffsetMinutes = customOffsetMinutes;

    const existing = await readCachedRemindersAsync(userId);
    await writeCachedRemindersAsync(userId, [
      created,
      ...existing.filter((item) => item.id !== created.id),
    ]);
    notifyHealthReminderSubscribers();

    if (created.scope === 'family' && created.isActive) {
      void notifyFamilyReminderChangeAsync({
        reminderId: created.id,
        eventType: 'reminder_created',
      });
    }

    return created;
  } catch (err: unknown) {
    if (scope === 'personal' && isSchemaFallbackError(err)) {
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

  if (current && !current.isCreatedByMe) {
    throw new Error('Hanya pembuat pengingat yang dapat mengubah jadwal ini.');
  }

  const nextTitle =
    input.title !== undefined ? input.title.trim() : current?.title ?? '';
  if (!nextTitle) {
    throw new Error('Nama pengingat wajib diisi.');
  }

  const nextScope: HealthReminderScope =
    input.scope ?? current?.scope ?? 'personal';
  const nextRecipientMode: HealthReminderRecipientMode =
    nextScope === 'family'
      ? (input.recipientMode ??
          (current?.recipientMode === 'all' ? 'all' : 'selected'))
      : 'self';
  const nextFamilyId =
    nextScope === 'family'
      ? (input.familyId !== undefined ? input.familyId : current?.familyId ?? null)
      : null;

  const nextRecipientUserIds =
    nextScope === 'family' && nextRecipientMode === 'selected'
      ? Array.from(
          new Set(
            (
              input.recipientUserIds ??
              current?.recipients.map((r) => r.recipientUserId) ??
              []
            )
              .map((rid) => rid.trim())
              .filter(Boolean)
          )
        )
      : [];

  if (nextScope === 'family' && !nextFamilyId) {
    throw new Error('Pengingat keluarga wajib terhubung ke grup keluarga aktif.');
  }
  if (
    nextScope === 'family' &&
    nextRecipientMode === 'selected' &&
    nextRecipientUserIds.length === 0
  ) {
    throw new Error('Pilih minimal satu anggota keluarga penerima.');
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
      : current?.familyMemberName ?? (nextScope === 'family' ? 'Keluarga' : 'Pribadi');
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
  const nextTimezone = input.timezone?.trim() || current?.timezone || getDeviceTimezone();
  const nowIso = new Date().toISOString();

  const previousRecipientUserIds =
    current?.recipients.map((r) => r.recipientUserId) ?? [];
  const wasFamilyActive = current?.scope === 'family' && current?.isActive === true;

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

      const migration08Update = {
        ...baseUpdate,
        notification_offsets: nextOffsets,
        day_before_hour: nextDayBeforeHour,
        day_before_minute: nextDayBeforeMinute,
        custom_offset_minutes: nextCustomOffsetMinutes,
      };

      const v2Update = {
        ...migration08Update,
        scope: nextScope,
        recipient_mode: nextRecipientMode,
        family_id: nextFamilyId,
        subject_member_name: nextMemberName.slice(0, 120),
        timezone: nextTimezone,
      };

      let updateRes = await supabase
        .from('health_reminders')
        .update(v2Update)
        .eq('id', id)
        .select(REMINDER_SELECT_V2)
        .single();

      let usedV2Schema = !updateRes.error;

      if (updateRes.error && isSchemaFallbackError(updateRes.error)) {
        if (nextScope === 'family') {
          throw new Error(
            'Pembaruan pengingat keluarga memerlukan Migration 20 pada database Supabase.'
          );
        }
        updateRes = await supabase
          .from('health_reminders')
          .update(migration08Update)
          .eq('id', id)
          .select(REMINDER_SELECT_LEGACY)
          .single();

        if (updateRes.error && isSchemaFallbackError(updateRes.error)) {
          updateRes = await supabase
            .from('health_reminders')
            .update(baseUpdate)
            .eq('id', id)
            .select(REMINDER_SELECT_LEGACY)
            .single();
        }
      }

      if (updateRes.error || !updateRes.data) {
        if (updateRes.error && !isSchemaFallbackError(updateRes.error)) {
          throw new Error(
            updateRes.error.message || 'Gagal memperbarui pengingat.'
          );
        }
      } else {
        let syncedRecipients: DbReminderRecipientRow[] =
          (updateRes.data as DbHealthReminderRow).health_reminder_recipients ?? [];

        // Sinkronkan tabel health_reminder_recipients bila Migration 20 aktif
        if (usedV2Schema) {
          if (nextScope === 'family' && nextRecipientMode === 'selected') {
            if (input.recipientUserIds !== undefined || current?.recipientMode !== 'selected') {
              await supabase
                .from('health_reminder_recipients')
                .delete()
                .eq('reminder_id', id);

              const rowsToInsert = nextRecipientUserIds.map((rUid) => ({
                reminder_id: id,
                recipient_user_id: rUid,
                recipient_member_id:
                  input.recipientMemberIdByUserId?.[rUid] ??
                  current?.recipients.find((r) => r.recipientUserId === rUid)
                    ?.recipientMemberId ??
                  null,
              }));

              const { error: recErr } = await supabase
                .from('health_reminder_recipients')
                .insert(rowsToInsert);
              if (recErr) {
                throw new Error(
                  recErr.message || 'Gagal memperbarui daftar penerima pengingat.'
                );
              }
              syncedRecipients = rowsToInsert.map((r) => ({
                recipient_user_id: r.recipient_user_id,
                recipient_member_id: r.recipient_member_id,
              }));
            }
          } else {
            await supabase
              .from('health_reminder_recipients')
              .delete()
              .eq('reminder_id', id);
            syncedRecipients = [];
          }
        }

        const updated = mapDbRowToReminder(
          {
            ...(updateRes.data as DbHealthReminderRow),
            health_reminder_recipients: syncedRecipients,
          },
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

        if (updated.scope === 'family') {
          if (wasFamilyActive && !updated.isActive) {
            void notifyFamilyReminderChangeAsync({
              reminderId: updated.id,
              eventType: 'reminder_cancelled',
              previousRecipientUserIds,
            });
          } else if (updated.isActive) {
            void notifyFamilyReminderChangeAsync({
              reminderId: updated.id,
              eventType: 'reminder_updated',
            });
          }
        }

        return updated;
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
    viewerUserId: userId,
    scope: 'personal',
    recipientMode: 'self',
    familyId: null,
    familyMemberId: nextMemberId,
    familyMemberName: nextMemberName,
    creatorName: current?.creatorName ?? null,
    timezone: nextTimezone,
    scheduleVersion: (current?.scheduleVersion ?? 1) + 1,
    recipients: [],
    completions: current?.completions ?? [],
    isCreatedByMe: true,
    isAssignedToMe: true,
    canEdit: true,
    canDelete: true,
    canComplete: true,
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
  if (!item.canComplete) {
    throw new Error('Anda tidak memiliki izin untuk menandai pengingat ini.');
  }

  const todayStr = getLocalDateString();
  const targetOccurrenceDate = item.frequency === 'once' ? item.date : todayStr;
  const currentlyCompleted = computeHealthReminderStatus(item) === 'completed';
  const nextCompleted = !currentlyCompleted;
  const nowIso = new Date().toISOString();

  let finalCompleted = nextCompleted;
  let finalCompletedAt: string | null = nextCompleted ? nowIso : null;
  let finalOccurrenceDate = targetOccurrenceDate;

  if (!item.id.startsWith('local-rem-')) {
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'toggle_health_reminder_completion',
      {
        p_reminder_id: item.id,
        p_occurrence_date: targetOccurrenceDate,
      }
    );

    if (!rpcError && Array.isArray(rpcData) && rpcData.length > 0) {
      const row = rpcData[0] as {
        occurrence_date?: string;
        is_completed?: boolean;
        completed_at?: string | null;
      };
      finalCompleted = row.is_completed === true;
      finalCompletedAt = row.completed_at ?? null;
      finalOccurrenceDate = row.occurrence_date || targetOccurrenceDate;
    } else if (rpcError && isSchemaFallbackError(rpcError)) {
      // Fallback hanya untuk pengingat pribadi bila Migration 20 belum diterapkan
      if (item.scope === 'family') {
        throw new Error(
          'Penyelesaian pengingat keluarga memerlukan Migration 20 di Supabase.'
        );
      }
      const { error: updErr } = await supabase
        .from('health_reminders')
        .update({
          is_completed: item.frequency === 'once' ? nextCompleted : false,
          completed_at: nextCompleted ? nowIso : null,
          last_completed_date: nextCompleted ? todayStr : null,
          updated_at: nowIso,
        })
        .eq('id', item.id);

      if (updErr && !isSchemaFallbackError(updErr)) {
        throw new Error(updErr.message || 'Gagal memperbarui status selesai.');
      }
    } else if (rpcError) {
      throw new Error(rpcError.message || 'Gagal memperbarui status selesai.');
    }
  }

  const nextCompletions: HealthReminderCompletion[] = [
    ...item.completions.filter(
      (c) =>
        !(c.userId === userId && c.occurrenceDate === finalOccurrenceDate)
    ),
    {
      userId,
      occurrenceDate: finalOccurrenceDate,
      isCompleted: finalCompleted,
      completedAt: finalCompletedAt,
    },
  ];

  const updated: HealthReminderItem = {
    ...item,
    completions: nextCompletions,
    isCompleted: item.frequency === 'once' ? finalCompleted : false,
    completedAt: finalCompletedAt,
    lastCompletedDate: finalCompleted ? finalOccurrenceDate : null,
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
  id: string,
  itemHint?: HealthReminderItem | null
): Promise<void> {
  const cached = await readCachedRemindersAsync(userId);
  const target = itemHint ?? cached.find((item) => item.id === id) ?? null;

  if (target && !target.isCreatedByMe) {
    throw new Error('Hanya pembuat pengingat yang dapat menghapus jadwal ini.');
  }

  if (!id.startsWith('local-rem-')) {
    // Kirim pemberitahuan pembatalan SEBELUM baris dihapus agar server dapat memvalidasi pemilik & penerima
    if (target && target.scope === 'family' && target.isActive) {
      await notifyFamilyReminderChangeAsync({
        reminderId: id,
        eventType: 'reminder_cancelled',
        previousRecipientUserIds: target.recipients.map((r) => r.recipientUserId),
      });
    }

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

  await writeCachedRemindersAsync(
    userId,
    cached.filter((item) => item.id !== id)
  );
  notifyHealthReminderSubscribers();
}

/**
 * Berlangganan pembaruan Supabase Realtime untuk pengingat kesehatan (foreground sync).
 * Menggunakan debounce agar perubahan beruntun tidak memicu race condition.
 */
export function subscribeHealthRemindersRealtime(
  userId: string,
  onChange: () => void
): () => void {
  if (!userId.trim()) {
    return () => {};
  }

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let isDisposed = false;

  const scheduleNotify = () => {
    if (isDisposed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!isDisposed) {
        onChange();
      }
    }, 350);
  };

  const channelName = `carefam-health-reminders-${sanitizeScope(userId)}-${Date.now()}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'health_reminders' },
      scheduleNotify
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'health_reminder_recipients' },
      scheduleNotify
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'health_reminder_completions' },
      scheduleNotify
    )
    .subscribe();

  return () => {
    isDisposed = true;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    void supabase.removeChannel(channel);
  };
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
    familyRemindersEnabled: row.family_reminders_enabled !== false,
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
      const payload = {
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
        family_reminders_enabled: updated.familyRemindersEnabled,
        last_checkin_date: updated.lastCheckinDate,
        updated_at: updated.updatedAt,
      };

      const res = await supabase
        .from('user_notification_preferences')
        .upsert(payload, { onConflict: 'user_id' });

      // Fallback bila kolom family_reminders_enabled (Migration 20) belum dijalankan
      if (res.error && isSchemaFallbackError(res.error)) {
        const { family_reminders_enabled: _ignored, ...legacyPayload } = payload;
        await supabase
          .from('user_notification_preferences')
          .upsert(legacyPayload, { onConflict: 'user_id' });
      }
    } catch {
      // Cache lokal tetap tersimpan bila offline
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
