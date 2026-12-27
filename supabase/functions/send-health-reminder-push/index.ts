// Supabase Edge Function: send-health-reminder-push
// Sistem remote push KHUSUS Pengingat Kesehatan Keluarga CareFam
// (terpisah total dari Emergency SOS `send-sos-family-push` dan Edukasi `send-education-push`).
//
// Aksi yang didukung:
// 1. action = 'notify_change' (JWT user pembuat):
//    Mengirim notifikasi perubahan data ('reminder_created' | 'reminder_updated' | 'reminder_cancelled')
//    hanya kepada penerima sah di grup keluarga yang sama.
// 2. action = 'dispatch_due' (Scheduler secret `x-scheduler-secret` atau service_role):
//    Mematerialisasi jadwal horizon 8 hari, melakukan atomic claim (FOR UPDATE SKIP LOCKED)
//    terhadap job jatuh tempo, memvalidasi keanggotaan aktif, preferensi, penyelesaian per penerima,
//    dan mengirim Expo Push Notification ke seluruh token aktif penerima dengan idempotency key.
// 3. action = 'check_receipts' (Scheduler secret atau user pembuat/penerima):
//    Memeriksa Expo Push Receipts untuk ticket yang berstatus 'accepted'/'pending',
//    memperbarui status receipt di `health_reminder_notification_logs`, dan menonaktifkan token
//    yang gagal dengan `DeviceNotRegistered`.
//
// Keamanan & Privasi:
// - SUPABASE_SERVICE_ROLE_KEY dan HEALTH_REMINDER_SCHEDULER_SECRET hanya dibaca di server Deno.
// - Tidak pernah mempercayai daftar token atau daftar penerima mentah dari frontend.
// - Tidak pernah menyimpan raw token atau catatan klinis/diagnosis sensitif pada log maupun lock screen.
// - Tidak menggunakan channel `carefam-push-alerts` (khusus Emergency SOS).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

type ReminderChangeEventType =
  | 'reminder_created'
  | 'reminder_updated'
  | 'reminder_cancelled';

type ReminderLogEventType = ReminderChangeEventType | 'reminder_due';

interface HealthReminderPushRequest {
  action?: 'notify_change' | 'dispatch_due' | 'check_receipts';
  reminderId?: string;
  eventType?: ReminderChangeEventType;
  previousRecipientUserIds?: string[];
  limit?: number;
}

interface ReminderRow {
  id: string;
  user_id: string | null;
  family_id: string | null;
  family_member_id: string | null;
  scope: 'personal' | 'family';
  recipient_mode: 'self' | 'selected' | 'all';
  title: string;
  reminder_type: string;
  frequency: string;
  start_date: string;
  reminder_time: string;
  is_active: boolean;
  is_completed: boolean | null;
  schedule_version: number;
  subject_member_name: string | null;
}

interface DispatchJobRow {
  id: string;
  reminder_id: string;
  schedule_version: number;
  occurrence_date: string;
  offset_key: string;
  scheduled_for: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
}

interface TargetDevice {
  tokenId: string | null;
  token: string;
  userId: string;
  platform: string;
}

interface ExpoPushTicket {
  id?: string;
  status?: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

interface ExpoPushReceipt {
  status?: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

const EXPO_PUSH_SEND_ENDPOINT = 'https://exp.host/--/api/v2/push/send';
const EXPO_PUSH_RECEIPTS_ENDPOINT = 'https://exp.host/--/api/v2/push/getReceipts';

const CHECKUP_CHANNEL_ID = 'carefam-checkups';
const REMINDER_CHANNEL_ID = 'carefam-reminders';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-scheduler-secret',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function maskToken(token: string): string {
  const trimmed = token.trim();
  const s = trimmed.indexOf('[');
  const e = trimmed.lastIndexOf(']');
  if (s !== -1 && e > s + 8) {
    const inner = trimmed.slice(s + 1, e);
    return `${trimmed.slice(0, s + 1)}${inner.slice(0, 4)}****${inner.slice(-4)}]`;
  }
  return trimmed.length > 10
    ? `${trimmed.slice(0, 5)}****${trimmed.slice(-4)}`
    : '****';
}

async function shortSha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function resolveReminderChannelId(reminderType: string): string {
  if (
    reminderType === 'doctor_visit' ||
    reminderType === 'routine_check' ||
    reminderType === 'kontrol_rumah_sakit' ||
    reminderType === 'pemeriksaan_kesehatan'
  ) {
    return CHECKUP_CHANNEL_ID;
  }
  return REMINDER_CHANNEL_ID;
}

function buildPrivacySafeCopy(params: {
  eventType: ReminderLogEventType;
  reminderType: string;
  offsetKey?: string | null;
}): { title: string; body: string; channelId: string } {
  const channelId = resolveReminderChannelId(params.reminderType);
  const isCheckup = channelId === CHECKUP_CHANNEL_ID;

  if (params.eventType === 'reminder_created') {
    return {
      title: isCheckup
        ? 'Jadwal Kontrol Keluarga Baru'
        : 'Pengingat Kesehatan Keluarga Baru',
      body: isCheckup
        ? 'Anda menerima jadwal kontrol kesehatan keluarga baru di CareFam.'
        : 'Anda menerima pengingat kesehatan keluarga baru di CareFam.',
      channelId,
    };
  }

  if (params.eventType === 'reminder_updated') {
    return {
      title: 'Jadwal Pengingat Diperbarui',
      body: 'Pengingat kesehatan keluarga Anda telah diperbarui.',
      channelId,
    };
  }

  if (params.eventType === 'reminder_cancelled') {
    return {
      title: 'Pengingat Kesehatan Dibatalkan',
      body: 'Pengingat kesehatan keluarga yang sebelumnya dijadwalkan telah dibatalkan.',
      channelId,
    };
  }

  // eventType === 'reminder_due'
  if (isCheckup) {
    if (
      params.offsetKey === 'h_minus_1' ||
      params.offsetKey === 'h_minus_2' ||
      params.offsetKey === 'h_minus_7'
    ) {
      return {
        title: 'Jadwal Kontrol CareFam',
        body: 'Pengingat lebih awal: Anda memiliki jadwal kontrol kesehatan yang akan datang.',
        channelId,
      };
    }
    return {
      title: 'Jadwal Kontrol CareFam',
      body: 'Jadwal kontrol kesehatan Anda akan segera dimulai.',
      channelId,
    };
  }

  return {
    title: 'Pengingat Kesehatan CareFam',
    body: 'Anda memiliki pengingat kesehatan yang akan segera berlangsung.',
    channelId,
  };
}

function isAuthorizedSchedulerRequest(
  req: Request,
  serviceRoleKey: string
): boolean {
  const configuredSecret = Deno.env.get('HEALTH_REMINDER_SCHEDULER_SECRET')?.trim() ?? '';
  const providedSecret = req.headers.get('x-scheduler-secret')?.trim() ?? '';
  if (configuredSecret && providedSecret && timingSafeEqual(configuredSecret, providedSecret)) {
    return true;
  }

  const authHeader = req.headers.get('Authorization')?.trim() ?? '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && timingSafeEqual(token, serviceRoleKey)) {
      return true;
    }
  }

  return false;
}

async function deactivateInvalidTokens(
  adminClient: ReturnType<typeof createClient>,
  deadTokens: string[],
  reason: string
): Promise<void> {
  if (deadTokens.length === 0) return;
  const nowIso = new Date().toISOString();

  await adminClient
    .from('user_push_tokens')
    .update({
      is_active: false,
      last_error: reason,
      updated_at: nowIso,
    })
    .in('expo_push_token', deadTokens);

  await adminClient
    .from('user_notification_preferences')
    .update({
      expo_push_token: null,
      updated_at: nowIso,
    })
    .in('expo_push_token', deadTokens);
}

/**
 * Mengambil seluruh user_id anggota aktif pada sebuah family_id dari database server.
 */
async function getActiveFamilyUserIds(
  adminClient: ReturnType<typeof createClient>,
  familyId: string
): Promise<Set<string>> {
  const activeSet = new Set<string>();

  const [{ data: famRow }, { data: memberRows }] = await Promise.all([
    adminClient
      .from('families')
      .select('created_by')
      .eq('id', familyId)
      .maybeSingle(),
    adminClient
      .from('family_members')
      .select('user_id')
      .eq('family_id', familyId)
      .not('user_id', 'is', null),
  ]);

  if (famRow && typeof (famRow as { created_by?: unknown }).created_by === 'string') {
    activeSet.add((famRow as { created_by: string }).created_by);
  }

  for (const row of memberRows ?? []) {
    const uid = (row as { user_id?: unknown }).user_id;
    if (typeof uid === 'string' && uid.trim()) {
      activeSet.add(uid);
    }
  }

  return activeSet;
}

/**
 * Menentukan daftar penerima sah (user_id) untuk sebuah pengingat keluarga
 * dengan memvalidasi keanggotaan aktif pada saat pengiriman.
 */
async function resolveAuthorizedRecipientUserIds(
  adminClient: ReturnType<typeof createClient>,
  reminder: ReminderRow,
  options: {
    excludeUserId?: string | null;
    occurrenceDate?: string | null;
    extraValidatedUserIds?: string[];
  } = {}
): Promise<string[]> {
  if (reminder.scope !== 'family' || !reminder.family_id) {
    return [];
  }

  const activeFamilyUsers = await getActiveFamilyUserIds(
    adminClient,
    reminder.family_id
  );
  if (activeFamilyUsers.size === 0) {
    return [];
  }

  let candidateIds: string[] = [];

  if (reminder.recipient_mode === 'all') {
    candidateIds = Array.from(activeFamilyUsers);
  } else {
    const { data: recRows } = await adminClient
      .from('health_reminder_recipients')
      .select('recipient_user_id')
      .eq('reminder_id', reminder.id);

    const set = new Set<string>();
    for (const row of recRows ?? []) {
      const uid = (row as { recipient_user_id?: unknown }).recipient_user_id;
      if (typeof uid === 'string' && activeFamilyUsers.has(uid)) {
        set.add(uid);
      }
    }

    // Untuk event pembatalan / perubahan penerima, hanya sertakan user lama yang MASIH aktif di grup
    for (const extraUid of options.extraValidatedUserIds ?? []) {
      if (activeFamilyUsers.has(extraUid)) {
        set.add(extraUid);
      }
    }

    candidateIds = Array.from(set);
  }

  if (options.excludeUserId) {
    candidateIds = candidateIds.filter((uid) => uid !== options.excludeUserId);
  }

  if (candidateIds.length === 0) {
    return [];
  }

  // Untuk alarm terjadwal ('reminder_due'), lewati penerima yang sudah menandai occurrence selesai
  if (options.occurrenceDate) {
    const { data: completedRows } = await adminClient
      .from('health_reminder_completions')
      .select('user_id')
      .eq('reminder_id', reminder.id)
      .eq('occurrence_date', options.occurrenceDate)
      .eq('is_completed', true)
      .in('user_id', candidateIds);

    const completedSet = new Set(
      (completedRows ?? [])
        .map((r: { user_id?: unknown }) =>
          typeof r.user_id === 'string' ? r.user_id : ''
        )
        .filter(Boolean)
    );
    candidateIds = candidateIds.filter((uid) => !completedSet.has(uid));
  }

  if (candidateIds.length === 0) {
    return [];
  }

  // Hormati preferensi `family_reminders_enabled` (default TRUE jika baris preferensi belum dibuat)
  const { data: prefRows } = await adminClient
    .from('user_notification_preferences')
    .select('user_id, family_reminders_enabled')
    .in('user_id', candidateIds);

  const optedOutSet = new Set<string>();
  for (const row of prefRows ?? []) {
    const typed = row as {
      user_id?: string;
      family_reminders_enabled?: boolean | null;
    };
    if (typed.user_id && typed.family_reminders_enabled === false) {
      optedOutSet.add(typed.user_id);
    }
  }

  return candidateIds.filter((uid) => !optedOutSet.has(uid));
}

/**
 * Mengumpulkan seluruh token perangkat aktif milik daftar penerima sah (mendukung multi-device).
 */
async function collectActiveDevicesForUsers(
  adminClient: ReturnType<typeof createClient>,
  userIds: string[]
): Promise<TargetDevice[]> {
  if (userIds.length === 0) return [];

  const [{ data: tokenRows }, { data: legacyPrefRows }] = await Promise.all([
    adminClient
      .from('user_push_tokens')
      .select('id, user_id, expo_push_token, platform')
      .in('user_id', userIds)
      .eq('is_active', true),
    adminClient
      .from('user_notification_preferences')
      .select('user_id, expo_push_token')
      .in('user_id', userIds),
  ]);

  const seenTokens = new Set<string>();
  const devices: TargetDevice[] = [];

  for (const row of tokenRows ?? []) {
    const typed = row as {
      id?: string;
      user_id?: string;
      expo_push_token?: string | null;
      platform?: string | null;
    };
    if (
      typed.user_id &&
      typeof typed.expo_push_token === 'string' &&
      typed.expo_push_token.startsWith('ExponentPushToken[') &&
      !seenTokens.has(typed.expo_push_token)
    ) {
      seenTokens.add(typed.expo_push_token);
      devices.push({
        tokenId: typed.id ?? null,
        token: typed.expo_push_token,
        userId: typed.user_id,
        platform: typed.platform || 'unknown',
      });
    }
  }

  for (const row of legacyPrefRows ?? []) {
    const typed = row as { user_id?: string; expo_push_token?: string | null };
    if (
      typed.user_id &&
      typeof typed.expo_push_token === 'string' &&
      typed.expo_push_token.startsWith('ExponentPushToken[') &&
      !seenTokens.has(typed.expo_push_token)
    ) {
      seenTokens.add(typed.expo_push_token);
      devices.push({
        tokenId: null,
        token: typed.expo_push_token,
        userId: typed.user_id,
        platform: 'unknown',
      });
    }
  }

  return devices;
}

/**
 * Mengirim push ke Expo Push API secara idempotent dan mencatat setiap pengiriman ke
 * `public.health_reminder_notification_logs`.
 */
async function sendReminderPushBatchWithIdempotency(params: {
  adminClient: ReturnType<typeof createClient>;
  reminder: ReminderRow;
  eventType: ReminderLogEventType;
  senderUserId: string | null;
  devices: TargetDevice[];
  jobId?: string | null;
  occurrenceDate?: string | null;
  offsetKey?: string | null;
  attemptCount?: number;
  changeWindowKey?: string;
}): Promise<{
  acceptedCount: number;
  failedCount: number;
  skippedDuplicateCount: number;
  transientFailure: boolean;
  failureReasons: string[];
}> {
  const {
    adminClient,
    reminder,
    eventType,
    senderUserId,
    devices,
    jobId = null,
    occurrenceDate = null,
    offsetKey = null,
    attemptCount = 1,
    changeWindowKey,
  } = params;

  if (devices.length === 0) {
    return {
      acceptedCount: 0,
      failedCount: 0,
      skippedDuplicateCount: 0,
      transientFailure: false,
      failureReasons: [],
    };
  }

  // 1. Hitung idempotency_key unik per (reminder, version, occurrence, offset, event, tokenHash)
  const deviceWithKeys = await Promise.all(
    devices.map(async (dev) => {
      const tokenHash = await shortSha256Hex(dev.token);
      const idempotencyKey =
        eventType === 'reminder_due'
          ? `due:${reminder.id}:v${reminder.schedule_version}:${occurrenceDate ?? 'na'}:${offsetKey ?? 'at_time'}:${tokenHash}`
          : `chg:${eventType}:${reminder.id}:v${reminder.schedule_version}:${changeWindowKey ?? '0'}:${tokenHash}`;
      return { dev, idempotencyKey };
    })
  );

  // 2. Cek log yang sudah pernah diterima/berhasil agar tidak pernah mengirim ulang duplikat
  const allKeys = deviceWithKeys.map((d) => d.idempotencyKey);
  const { data: existingLogs } = await adminClient
    .from('health_reminder_notification_logs')
    .select('id, idempotency_key, delivery_status')
    .in('idempotency_key', allKeys);

  const existingMap = new Map<
    string,
    { id: string; delivery_status: string }
  >();
  for (const row of existingLogs ?? []) {
    const typed = row as {
      id: string;
      idempotency_key: string;
      delivery_status: string;
    };
    existingMap.set(typed.idempotency_key, {
      id: typed.id,
      delivery_status: typed.delivery_status,
    });
  }

  const pendingToSend = deviceWithKeys.filter(({ idempotencyKey }) => {
    const existing = existingMap.get(idempotencyKey);
    if (!existing) return true;
    // Jangan kirim ulang bila sudah 'accepted' atau 'skipped' atau 'cancelled'
    return existing.delivery_status === 'retry' || existing.delivery_status === 'pending';
  });

  const skippedDuplicateCount = deviceWithKeys.length - pendingToSend.length;
  if (pendingToSend.length === 0) {
    return {
      acceptedCount: 0,
      failedCount: 0,
      skippedDuplicateCount,
      transientFailure: false,
      failureReasons: [],
    };
  }

  const copy = buildPrivacySafeCopy({
    eventType,
    reminderType: reminder.reminder_type,
    offsetKey,
  });

  let acceptedCount = 0;
  let failedCount = 0;
  let transientFailure = false;
  const failureReasonSet = new Set<string>();
  const deadTokens: string[] = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < pendingToSend.length; i += 100) {
    const batch = pendingToSend.slice(i, i + 100);
    const messages = batch.map(({ dev }) => ({
      to: dev.token,
      sound: 'default',
      priority: 'high',
      interruptionLevel: 'active',
      channelId: copy.channelId,
      title: copy.title,
      body: copy.body,
      data: {
        type: 'health_reminder',
        screen: 'health-reminder',
        reminderId: reminder.id,
        eventType,
        scope: 'family',
        ...(occurrenceDate ? { occurrenceDate } : {}),
        ...(offsetKey ? { offsetKey } : {}),
      },
    }));

    let pushRes: Response | null = null;
    let networkErrMsg: string | null = null;

    try {
      pushRes = await fetch(EXPO_PUSH_SEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });
    } catch (netErr: unknown) {
      transientFailure = true;
      networkErrMsg =
        netErr instanceof Error
          ? netErr.message
          : 'Gagal menghubungi Expo Push API.';
      failureReasonSet.add(networkErrMsg);
    }

    if (!pushRes || !pushRes.ok) {
      const httpCode = pushRes ? pushRes.status : 0;
      const errMsg =
        networkErrMsg ?? `Expo Push API mengembalikan HTTP ${httpCode}.`;
      if (!pushRes || httpCode >= 500 || httpCode === 429) {
        transientFailure = true;
      }
      failureReasonSet.add(errMsg);

      for (const { dev, idempotencyKey } of batch) {
        failedCount += 1;
        const deliveryStatus = transientFailure ? 'retry' : 'failed';
        await adminClient.from('health_reminder_notification_logs').upsert(
          {
            reminder_id: reminder.id,
            job_id: jobId,
            event_type: eventType,
            occurrence_date: occurrenceDate,
            offset_key: offsetKey,
            schedule_version: reminder.schedule_version,
            sender_user_id: senderUserId,
            recipient_user_id: dev.userId,
            token_id: dev.tokenId,
            platform: dev.platform,
            masked_token: maskToken(dev.token),
            delivery_status: deliveryStatus,
            attempt_count: attemptCount,
            ticket_error_code: httpCode ? `HTTP_${httpCode}` : 'NETWORK_ERROR',
            ticket_error_message: errMsg,
            idempotency_key: idempotencyKey,
            updated_at: nowIso,
          },
          { onConflict: 'idempotency_key' }
        );
      }
      continue;
    }

    const pushJson = (await pushRes.json()) as { data?: ExpoPushTicket[] };
    const tickets = Array.isArray(pushJson.data) ? pushJson.data : [];

    for (let idx = 0; idx < batch.length; idx += 1) {
      const { dev, idempotencyKey } = batch[idx];
      const ticket = tickets[idx];

      if (ticket?.status === 'ok') {
        acceptedCount += 1;
        await adminClient.from('health_reminder_notification_logs').upsert(
          {
            reminder_id: reminder.id,
            job_id: jobId,
            event_type: eventType,
            occurrence_date: occurrenceDate,
            offset_key: offsetKey,
            schedule_version: reminder.schedule_version,
            sender_user_id: senderUserId,
            recipient_user_id: dev.userId,
            token_id: dev.tokenId,
            platform: dev.platform,
            masked_token: maskToken(dev.token),
            delivery_status: 'accepted',
            attempt_count: attemptCount,
            ticket_id: ticket.id ?? null,
            receipt_status: ticket.id ? 'pending' : null,
            idempotency_key: idempotencyKey,
            sent_at: nowIso,
            updated_at: nowIso,
          },
          { onConflict: 'idempotency_key' }
        );
      } else {
        failedCount += 1;
        const errCode = ticket?.details?.error || 'EXPO_TICKET_ERROR';
        const errMsg =
          ticket?.message || `Expo Push API menolak ticket (${errCode}).`;
        failureReasonSet.add(`${errCode}: ${errMsg}`);

        if (errCode === 'DeviceNotRegistered') {
          deadTokens.push(dev.token);
        }

        const isRetryable =
          errCode === 'MessageRateExceeded' || errCode === 'ExpoError';
        if (isRetryable) {
          transientFailure = true;
        }

        await adminClient.from('health_reminder_notification_logs').upsert(
          {
            reminder_id: reminder.id,
            job_id: jobId,
            event_type: eventType,
            occurrence_date: occurrenceDate,
            offset_key: offsetKey,
            schedule_version: reminder.schedule_version,
            sender_user_id: senderUserId,
            recipient_user_id: dev.userId,
            token_id: dev.tokenId,
            platform: dev.platform,
            masked_token: maskToken(dev.token),
            delivery_status: isRetryable ? 'retry' : 'failed',
            attempt_count: attemptCount,
            ticket_id: ticket?.id ?? null,
            ticket_error_code: errCode,
            ticket_error_message: errMsg,
            idempotency_key: idempotencyKey,
            updated_at: nowIso,
          },
          { onConflict: 'idempotency_key' }
        );
      }
    }
  }

  if (deadTokens.length > 0) {
    await deactivateInvalidTokens(
      adminClient,
      deadTokens,
      'DeviceNotRegistered'
    );
  }

  return {
    acceptedCount,
    failedCount,
    skippedDuplicateCount,
    transientFailure,
    failureReasons: Array.from(failureReasonSet),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse(
        { error: 'Konfigurasi server Supabase belum lengkap.' },
        500
      );
    }

    const body = (await req.json().catch(() => ({}))) as HealthReminderPushRequest;
    const action = body.action ?? 'dispatch_due';
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // =========================================================================
    // AKSI 1: DISPATCH DUE JOBS (SERVER-SIDE SCHEDULER ONLY)
    // =========================================================================
    if (action === 'dispatch_due') {
      if (!isAuthorizedSchedulerRequest(req, serviceRoleKey)) {
        return jsonResponse(
          { error: 'Akses scheduler tidak sah.' },
          401
        );
      }

      // Periksa sakelar global system_settings
      const { data: sysSettings } = await adminClient
        .from('system_settings')
        .select('system_notifications_enabled')
        .eq('id', 'global')
        .maybeSingle();

      if (sysSettings && sysSettings.system_notifications_enabled === false) {
        return jsonResponse({
          ok: true,
          skippedBySettings: true,
          claimedJobs: 0,
          message: 'Notifikasi sistem global sedang dinonaktifkan.',
        });
      }

      // 1. Materialisasi jadwal recurring / horizon 8 hari ke depan
      await adminClient.rpc('materialize_health_reminder_jobs', {
        p_reminder_id: null,
        p_horizon_days: 8,
      });

      // 2. Atomic claim (FOR UPDATE SKIP LOCKED) agar 2 scheduler paralel tidak pernah bentrok
      const workerId = `edge-${crypto.randomUUID().slice(0, 12)}`;
      const claimLimit =
        typeof body.limit === 'number' && Number.isFinite(body.limit)
          ? Math.max(1, Math.min(100, Math.floor(body.limit)))
          : 50;

      const { data: claimedRows, error: claimErr } = await adminClient.rpc(
        'claim_due_health_reminder_jobs',
        {
          p_worker_id: workerId,
          p_limit: claimLimit,
          p_stale_lock_minutes: 5,
        }
      );

      if (claimErr) {
        return jsonResponse(
          { error: `Gagal mengklaim job pengingat: ${claimErr.message}` },
          500
        );
      }

      const jobs = (claimedRows as DispatchJobRow[] | null) ?? [];
      if (jobs.length === 0) {
        return jsonResponse({
          ok: true,
          claimedJobs: 0,
          sentJobs: 0,
          skippedJobs: 0,
          retriedJobs: 0,
          failedJobs: 0,
        });
      }

      const reminderIds = Array.from(new Set(jobs.map((j) => j.reminder_id)));
      const { data: remRows } = await adminClient
        .from('health_reminders')
        .select(
          'id, user_id, family_id, family_member_id, scope, recipient_mode, title, reminder_type, frequency, start_date, reminder_time, is_active, is_completed, schedule_version, subject_member_name'
        )
        .in('id', reminderIds);

      const remMap = new Map<string, ReminderRow>();
      for (const row of (remRows as ReminderRow[] | null) ?? []) {
        remMap.set(row.id, row);
      }

      let sentJobs = 0;
      let skippedJobs = 0;
      let retriedJobs = 0;
      let failedJobs = 0;

      for (const job of jobs) {
        const nowIso = new Date().toISOString();
        const reminder = remMap.get(job.reminder_id);

        if (
          !reminder ||
          reminder.scope !== 'family' ||
          !reminder.family_id ||
          !reminder.is_active ||
          reminder.schedule_version !== job.schedule_version ||
          (reminder.frequency === 'once' && reminder.is_completed === true)
        ) {
          skippedJobs += 1;
          await adminClient
            .from('health_reminder_dispatch_jobs')
            .update({
              status: 'cancelled',
              last_error: 'Pengingat sudah berubah versi, nonaktif, atau selesai.',
              processed_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', job.id);
          continue;
        }

        // Validasi keanggotaan aktif, penerima sah, completion per penerima, & preferensi
        const recipientUserIds = await resolveAuthorizedRecipientUserIds(
          adminClient,
          reminder,
          { occurrenceDate: job.occurrence_date }
        );

        if (recipientUserIds.length === 0) {
          skippedJobs += 1;
          await adminClient
            .from('health_reminder_dispatch_jobs')
            .update({
              status: 'skipped',
              last_error:
                'Tidak ada penerima aktif yang memenuhi syarat atau seluruh penerima sudah menyelesaikan jadwal.',
              processed_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', job.id);
          continue;
        }

        const devices = await collectActiveDevicesForUsers(
          adminClient,
          recipientUserIds
        );

        if (devices.length === 0) {
          skippedJobs += 1;
          await adminClient
            .from('health_reminder_dispatch_jobs')
            .update({
              status: 'skipped',
              last_error: 'Penerima belum memiliki Expo Push Token aktif.',
              processed_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', job.id);
          continue;
        }

        const dispatch = await sendReminderPushBatchWithIdempotency({
          adminClient,
          reminder,
          eventType: 'reminder_due',
          senderUserId: reminder.user_id,
          devices,
          jobId: job.id,
          occurrenceDate: job.occurrence_date,
          offsetKey: job.offset_key,
          attemptCount: job.attempt_count,
        });

        if (dispatch.transientFailure && job.attempt_count < job.max_attempts) {
          retriedJobs += 1;
          const retryDelayMinutes = job.attempt_count === 1 ? 2 : 5;
          const nextRetryIso = new Date(
            Date.now() + retryDelayMinutes * 60_000
          ).toISOString();
          await adminClient
            .from('health_reminder_dispatch_jobs')
            .update({
              status: 'retry',
              next_retry_at: nextRetryIso,
              last_error: dispatch.failureReasons.join(' | ').slice(0, 500),
              updated_at: nowIso,
            })
            .eq('id', job.id);
        } else if (dispatch.acceptedCount > 0 || dispatch.skippedDuplicateCount > 0) {
          sentJobs += 1;
          await adminClient
            .from('health_reminder_dispatch_jobs')
            .update({
              status: 'sent',
              last_error:
                dispatch.failureReasons.length > 0
                  ? dispatch.failureReasons.join(' | ').slice(0, 500)
                  : null,
              processed_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', job.id);
        } else {
          failedJobs += 1;
          await adminClient
            .from('health_reminder_dispatch_jobs')
            .update({
              status: 'failed',
              last_error:
                dispatch.failureReasons.join(' | ').slice(0, 500) ||
                'Pengiriman gagal ke seluruh perangkat penerima.',
              processed_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', job.id);
        }
      }

      return jsonResponse({
        ok: true,
        claimedJobs: jobs.length,
        sentJobs,
        skippedJobs,
        retriedJobs,
        failedJobs,
      });
    }

    // =========================================================================
    // AKSI 2: NOTIFY CHANGE (CREATED / UPDATED / CANCELLED — AUTHENTICATED CREATOR)
    // =========================================================================
    if (action === 'notify_change') {
      const authHeader = req.headers.get('Authorization');
      if (!authHeader) {
        return jsonResponse(
          { error: 'Header Authorization tidak ditemukan.' },
          401
        );
      }

      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const {
        data: { user },
        error: authErr,
      } = await userClient.auth.getUser();

      if (authErr || !user) {
        return jsonResponse({ error: 'Sesi pengguna tidak valid.' }, 401);
      }

      const reminderId =
        typeof body.reminderId === 'string' ? body.reminderId.trim() : '';
      const eventType = body.eventType;

      if (
        !reminderId ||
        (eventType !== 'reminder_created' &&
          eventType !== 'reminder_updated' &&
          eventType !== 'reminder_cancelled')
      ) {
        return jsonResponse(
          { error: 'reminderId dan eventType yang valid wajib disertakan.' },
          400
        );
      }

      const { data: sysSettings } = await adminClient
        .from('system_settings')
        .select('system_notifications_enabled')
        .eq('id', 'global')
        .maybeSingle();

      if (sysSettings && sysSettings.system_notifications_enabled === false) {
        return jsonResponse({
          ok: true,
          acceptedCount: 0,
          skippedBySettings: true,
          message: 'Notifikasi sistem global sedang dinonaktifkan.',
        });
      }

      const { data: remRow, error: remErr } = await adminClient
        .from('health_reminders')
        .select(
          'id, user_id, family_id, family_member_id, scope, recipient_mode, title, reminder_type, frequency, start_date, reminder_time, is_active, is_completed, schedule_version, subject_member_name'
        )
        .eq('id', reminderId)
        .maybeSingle();

      if (remErr || !remRow) {
        return jsonResponse(
          { error: 'Pengingat kesehatan tidak ditemukan.' },
          404
        );
      }

      const reminder = remRow as ReminderRow;

      // Hanya pembuat pengingat yang boleh memicu pemberitahuan perubahan
      if (reminder.user_id !== user.id) {
        return jsonResponse(
          { error: 'Hanya pembuat pengingat yang berwenang mengirim pemberitahuan perubahan.' },
          403
        );
      }

      if (reminder.scope !== 'family' || !reminder.family_id) {
        return jsonResponse({
          ok: true,
          acceptedCount: 0,
          message: 'Pengingat pribadi tidak mengirimkan remote push ke keluarga.',
        });
      }

      // Pastikan pembuat masih anggota aktif grup
      const activeFamilyUsers = await getActiveFamilyUserIds(
        adminClient,
        reminder.family_id
      );
      if (!activeFamilyUsers.has(user.id)) {
        return jsonResponse(
          { error: 'Anda bukan anggota aktif dari grup keluarga pengingat ini.' },
          403
        );
      }

      // Untuk pembatalan, batalkan seluruh job pending/retry milik pengingat ini segera
      if (eventType === 'reminder_cancelled') {
        await adminClient
          .from('health_reminder_dispatch_jobs')
          .update({
            status: 'cancelled',
            last_error: 'Pengingat dibatalkan atau dihapus oleh pembuat.',
            processed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('reminder_id', reminder.id)
          .in('status', ['pending', 'retry']);
      }

      // Untuk perubahan data, kecualikan pembuat sendiri agar tidak menerima notifikasi atas aksinya sendiri
      const extraIds = Array.isArray(body.previousRecipientUserIds)
        ? body.previousRecipientUserIds.filter(
            (id): id is string => typeof id === 'string' && id.trim().length > 0
          )
        : [];

      const recipientUserIds = await resolveAuthorizedRecipientUserIds(
        adminClient,
        reminder,
        {
          excludeUserId: user.id,
          extraValidatedUserIds:
            eventType === 'reminder_cancelled' ? extraIds : [],
        }
      );

      if (recipientUserIds.length === 0) {
        return jsonResponse({
          ok: true,
          acceptedCount: 0,
          failedCount: 0,
          message: 'Tidak ada penerima anggota keluarga lain untuk diberitahu.',
        });
      }

      const devices = await collectActiveDevicesForUsers(
        adminClient,
        recipientUserIds
      );

      if (devices.length === 0) {
        return jsonResponse({
          ok: true,
          acceptedCount: 0,
          failedCount: 0,
          message: 'Penerima belum memiliki perangkat dengan Expo Push Token aktif.',
        });
      }

      // Window 10 detik untuk idempotency perubahan agar double-tap tidak memicu duplikasi
      const changeWindowKey = String(Math.floor(Date.now() / 10_000));

      const dispatch = await sendReminderPushBatchWithIdempotency({
        adminClient,
        reminder,
        eventType,
        senderUserId: user.id,
        devices,
        changeWindowKey,
      });

      return jsonResponse({
        ok: true,
        acceptedCount: dispatch.acceptedCount,
        failedCount: dispatch.failedCount,
        skippedDuplicateCount: dispatch.skippedDuplicateCount,
        failureReasons: dispatch.failureReasons,
      });
    }

    // =========================================================================
    // AKSI 3: CHECK RECEIPTS (SCHEDULER SECRET ATAU CREATOR/RECIPIENT)
    // =========================================================================
    if (action === 'check_receipts') {
      const isScheduler = isAuthorizedSchedulerRequest(req, serviceRoleKey);
      let callerUserId: string | null = null;

      if (!isScheduler) {
        const authHeader = req.headers.get('Authorization');
        if (!authHeader) {
          return jsonResponse({ error: 'Autentikasi diperlukan.' }, 401);
        }
        const userClient = createClient(supabaseUrl, supabaseAnonKey, {
          global: { headers: { Authorization: authHeader } },
        });
        const {
          data: { user },
          error: authErr,
        } = await userClient.auth.getUser();
        if (authErr || !user) {
          return jsonResponse({ error: 'Sesi pengguna tidak valid.' }, 401);
        }
        callerUserId = user.id;
      }

      const checkLimit =
        typeof body.limit === 'number' && Number.isFinite(body.limit)
          ? Math.max(1, Math.min(200, Math.floor(body.limit)))
          : 100;

      let query = adminClient
        .from('health_reminder_notification_logs')
        .select('id, ticket_id, token_id')
        .eq('delivery_status', 'accepted')
        .eq('receipt_status', 'pending')
        .not('ticket_id', 'is', null)
        .order('created_at', { ascending: true })
        .limit(checkLimit);

      if (!isScheduler && callerUserId) {
        if (typeof body.reminderId === 'string' && body.reminderId.trim()) {
          query = query.eq('reminder_id', body.reminderId.trim());
        }
        query = query.or(
          `sender_user_id.eq.${callerUserId},recipient_user_id.eq.${callerUserId}`
        );
      }

      const { data: pendingLogs, error: logErr } = await query;

      if (logErr || !pendingLogs || pendingLogs.length === 0) {
        return jsonResponse({
          ok: true,
          checkedCount: 0,
          okCount: 0,
          errorCount: 0,
          pendingCount: 0,
        });
      }

      const typedLogs = pendingLogs as Array<{
        id: string;
        ticket_id: string | null;
        token_id: string | null;
      }>;
      const ticketIds = typedLogs
        .map((r) => r.ticket_id)
        .filter((id): id is string => Boolean(id));

      const receiptRes = await fetch(EXPO_PUSH_RECEIPTS_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ids: ticketIds }),
      });

      if (!receiptRes.ok) {
        return jsonResponse(
          { error: `Expo Push Receipts API gagal (HTTP ${receiptRes.status}).` },
          502
        );
      }

      const receiptJson = (await receiptRes.json()) as {
        data?: Record<string, ExpoPushReceipt>;
      };
      const receiptMap = receiptJson.data ?? {};
      const nowIso = new Date().toISOString();

      let okCount = 0;
      let errorCount = 0;
      let pendingCount = 0;
      const deadTokenIds: string[] = [];

      for (const row of typedLogs) {
        if (!row.ticket_id) continue;
        const receipt = receiptMap[row.ticket_id];
        if (!receipt) {
          pendingCount += 1;
          continue;
        }

        if (receipt.status === 'ok') {
          okCount += 1;
          await adminClient
            .from('health_reminder_notification_logs')
            .update({
              receipt_status: 'ok',
              receipt_checked_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', row.id);
        } else {
          errorCount += 1;
          const errCode = receipt.details?.error || 'RECEIPT_ERROR';
          const errMsg = receipt.message || `Receipt gagal (${errCode}).`;
          if (errCode === 'DeviceNotRegistered' && row.token_id) {
            deadTokenIds.push(row.token_id);
          }
          await adminClient
            .from('health_reminder_notification_logs')
            .update({
              receipt_status: 'error',
              receipt_error_code: errCode,
              receipt_error_message: errMsg,
              receipt_checked_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', row.id);
        }
      }

      if (deadTokenIds.length > 0) {
        await adminClient
          .from('user_push_tokens')
          .update({
            is_active: false,
            last_error: 'DeviceNotRegistered',
            updated_at: nowIso,
          })
          .in('id', deadTokenIds);
      }

      return jsonResponse({
        ok: true,
        checkedCount: ticketIds.length,
        okCount,
        errorCount,
        pendingCount,
      });
    }

    return jsonResponse({ error: `Aksi '${String(action)}' tidak dikenali.` }, 400);
  } catch (err: unknown) {
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Kesalahan server saat memproses push pengingat kesehatan.',
      },
      500
    );
  }
});
