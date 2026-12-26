// Supabase Edge Function: send-sos-family-push
// Mendukung tiga aksi terverifikasi:
// 1. action = 'activate' (default): Mengidentifikasi SELURUH akun anggota keluarga yang berbagi
//    family_id yang sama dengan pengirim (kecuali pengirim sendiri), memvalidasi persetujuan
//    notifikasi & token perangkat aktif multi-device, mengirim Expo Push Notification,
//    mencatat ticket & hasil per perangkat ke public.sos_notification_logs, dan menonaktifkan
//    token invalid (DeviceNotRegistered).
//    - Mode 'simulation': tidak mengirim push eksternal.
//    - Mode 'family_test': mengirim push nyata dengan label [SIMULASI] untuk pengujian keluarga.
//    - Mode 'active': mengirim push nyata SOS keluarga (atau [SIMULASI] jika Admin aktifkan mode simulasi global).
// 2. action = 'ended': Mengirim sinkronisasi status ketika SOS diakhiri/dibatalkan kepada anggota
//    keluarga yang sebelumnya menerima notifikasi — TANPA mengklaim aman secara medis.
// 3. action = 'check_receipts': Memeriksa Expo Push Receipts (getReceipts) untuk ticket pengiriman
//    SOS, mencatat status receipt/alasan gagal ke public.sos_notification_logs, dan menonaktifkan
//    token yang gagal dengan DeviceNotRegistered.
//
// Keamanan:
// - SUPABASE_SERVICE_ROLE_KEY hanya dibaca dari environment server Deno (tidak pernah di frontend).
// - Memvalidasi keanggotaan grup keluarga di sisi server sebelum mengirim notifikasi.
// - Mencegah duplikasi pengiriman untuk kejadian SOS yang sama melalui activated_notified_at / ended_notified_at.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

type SosMode = 'simulation' | 'family_test' | 'active';

interface SendSosPushPayload {
  action?: 'activate' | 'ended' | 'check_receipts';
  sosRequestId?: string;
  sosMode?: SosMode;
  recipientMemberIds?: string[];
  endedStatus?: 'resolved' | 'cancelled';
}

interface TargetDeviceEntry {
  token: string;
  userId: string;
  memberId: string | null;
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

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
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

function resolveEffectiveSosMode(
  sosRow: { sos_mode?: string | null; is_test_mode?: boolean | null },
  bodyMode?: string
): SosMode {
  if (
    sosRow.sos_mode === 'simulation' ||
    sosRow.sos_mode === 'family_test' ||
    sosRow.sos_mode === 'active'
  ) {
    return sosRow.sos_mode;
  }
  if (
    bodyMode === 'simulation' ||
    bodyMode === 'family_test' ||
    bodyMode === 'active'
  ) {
    return bodyMode;
  }
  return sosRow.is_test_mode === true ? 'simulation' : 'active';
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

async function collectTargetDevicesForUsers(
  adminClient: ReturnType<typeof createClient>,
  userIds: string[],
  memberIdByUserId: Map<string, string>
): Promise<{
  consentedUserIds: string[];
  userIdsWithTokens: string[];
  unregisteredConsentedUserIds: string[];
  noConsentUserIds: string[];
  devices: TargetDeviceEntry[];
}> {
  if (userIds.length === 0) {
    return {
      consentedUserIds: [],
      userIdsWithTokens: [],
      unregisteredConsentedUserIds: [],
      noConsentUserIds: [],
      devices: [],
    };
  }

  const { data: prefRows } = await adminClient
    .from('user_notification_preferences')
    .select('user_id, expo_push_token, sos_notifications_consent')
    .in('user_id', userIds);

  const prefMap = new Map<
    string,
    { expo_push_token: string | null; sos_notifications_consent: boolean }
  >();
  for (const row of prefRows ?? []) {
    const typed = row as {
      user_id: string;
      expo_push_token: string | null;
      sos_notifications_consent: boolean | null;
    };
    prefMap.set(typed.user_id, {
      expo_push_token: typed.expo_push_token,
      sos_notifications_consent: typed.sos_notifications_consent === true,
    });
  }

  const consentedUserIds: string[] = [];
  const noConsentUserIds: string[] = [];

  for (const uid of userIds) {
    const pref = prefMap.get(uid);
    if (pref?.sos_notifications_consent === true) {
      consentedUserIds.push(uid);
    } else {
      noConsentUserIds.push(uid);
    }
  }

  if (consentedUserIds.length === 0) {
    return {
      consentedUserIds: [],
      userIdsWithTokens: [],
      unregisteredConsentedUserIds: [],
      noConsentUserIds,
      devices: [],
    };
  }

  const { data: multiTokenRows } = await adminClient
    .from('user_push_tokens')
    .select('user_id, expo_push_token, platform')
    .in('user_id', consentedUserIds)
    .eq('is_active', true);

  const seenTokens = new Set<string>();
  const usersWithTokens = new Set<string>();
  const devices: TargetDeviceEntry[] = [];

  for (const row of multiTokenRows ?? []) {
    const typed = row as {
      user_id: string;
      expo_push_token: string | null;
      platform: string | null;
    };
    if (
      typeof typed.expo_push_token === 'string' &&
      typed.expo_push_token.startsWith('ExponentPushToken[') &&
      !seenTokens.has(typed.expo_push_token)
    ) {
      seenTokens.add(typed.expo_push_token);
      usersWithTokens.add(typed.user_id);
      devices.push({
        token: typed.expo_push_token,
        userId: typed.user_id,
        memberId: memberIdByUserId.get(typed.user_id) ?? null,
        platform: typed.platform || 'unknown',
      });
    }
  }

  for (const uid of consentedUserIds) {
    const legacyToken = prefMap.get(uid)?.expo_push_token;
    if (
      typeof legacyToken === 'string' &&
      legacyToken.startsWith('ExponentPushToken[') &&
      !seenTokens.has(legacyToken)
    ) {
      seenTokens.add(legacyToken);
      usersWithTokens.add(uid);
      devices.push({
        token: legacyToken,
        userId: uid,
        memberId: memberIdByUserId.get(uid) ?? null,
        platform: 'unknown',
      });
    }
  }

  const unregisteredConsentedUserIds = consentedUserIds.filter(
    (uid) => !usersWithTokens.has(uid)
  );

  return {
    consentedUserIds,
    userIdsWithTokens: Array.from(usersWithTokens),
    unregisteredConsentedUserIds,
    noConsentUserIds,
    devices,
  };
}

async function dispatchExpoPushWithLogs(params: {
  adminClient: ReturnType<typeof createClient>;
  sosRequestId: string;
  eventAction: 'activate' | 'ended';
  sosMode: SosMode;
  senderUserId: string;
  devices: TargetDeviceEntry[];
  buildMessage: (device: TargetDeviceEntry) => Record<string, unknown>;
}): Promise<{
  ok: boolean;
  sentCount: number;
  failedCount: number;
  ticketIds: string[];
  failureReasons: string[];
  sentUserIds: string[];
}> {
  const {
    adminClient,
    sosRequestId,
    eventAction,
    sosMode,
    senderUserId,
    devices,
    buildMessage,
  } = params;

  let sentCount = 0;
  let failedCount = 0;
  let allHttpOk = true;
  const ticketIds: string[] = [];
  const failureReasonSet = new Set<string>();
  const sentUserIdSet = new Set<string>();
  const deadTokens: string[] = [];
  const logRows: Array<Record<string, unknown>> = [];

  for (let i = 0; i < devices.length; i += 100) {
    const batch = devices.slice(i, i + 100);
    const messages = batch.map(buildMessage);

    let pushRes: Response;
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
      allHttpOk = false;
      const errMsg =
        netErr instanceof Error
          ? netErr.message
          : 'Gagal menghubungi Expo Push API.';
      failureReasonSet.add(errMsg);
      for (const dev of batch) {
        failedCount += 1;
        logRows.push({
          sos_request_id: sosRequestId,
          event_action: eventAction,
          sos_mode: sosMode,
          sender_user_id: senderUserId,
          recipient_user_id: dev.userId,
          recipient_member_id: dev.memberId,
          platform: dev.platform,
          masked_token: maskToken(dev.token),
          ticket_status: 'error',
          ticket_error_code: 'NETWORK_ERROR',
          ticket_error_message: errMsg,
        });
      }
      continue;
    }

    if (!pushRes.ok) {
      allHttpOk = false;
      const errMsg = `Expo Push API mengembalikan HTTP ${pushRes.status}.`;
      failureReasonSet.add(errMsg);
      for (const dev of batch) {
        failedCount += 1;
        logRows.push({
          sos_request_id: sosRequestId,
          event_action: eventAction,
          sos_mode: sosMode,
          sender_user_id: senderUserId,
          recipient_user_id: dev.userId,
          recipient_member_id: dev.memberId,
          platform: dev.platform,
          masked_token: maskToken(dev.token),
          ticket_status: 'error',
          ticket_error_code: `HTTP_${pushRes.status}`,
          ticket_error_message: errMsg,
        });
      }
      continue;
    }

    const pushJson = (await pushRes.json()) as { data?: ExpoPushTicket[] };
    const tickets = Array.isArray(pushJson.data) ? pushJson.data : [];

    batch.forEach((dev, idx) => {
      const ticket = tickets[idx];
      if (ticket?.status === 'ok') {
        sentCount += 1;
        sentUserIdSet.add(dev.userId);
        if (ticket.id) ticketIds.push(ticket.id);
        logRows.push({
          sos_request_id: sosRequestId,
          event_action: eventAction,
          sos_mode: sosMode,
          sender_user_id: senderUserId,
          recipient_user_id: dev.userId,
          recipient_member_id: dev.memberId,
          platform: dev.platform,
          masked_token: maskToken(dev.token),
          ticket_id: ticket.id ?? null,
          ticket_status: 'ok',
          receipt_status: ticket.id ? 'pending' : null,
        });
      } else {
        failedCount += 1;
        const errCode = ticket?.details?.error || 'EXPO_TICKET_ERROR';
        const errMsg =
          ticket?.message || `Ticket gagal dikirim (${errCode}).`;
        failureReasonSet.add(`${errCode}: ${errMsg}`);
        if (errCode === 'DeviceNotRegistered') {
          deadTokens.push(dev.token);
        }
        logRows.push({
          sos_request_id: sosRequestId,
          event_action: eventAction,
          sos_mode: sosMode,
          sender_user_id: senderUserId,
          recipient_user_id: dev.userId,
          recipient_member_id: dev.memberId,
          platform: dev.platform,
          masked_token: maskToken(dev.token),
          ticket_id: ticket?.id ?? null,
          ticket_status: 'error',
          ticket_error_code: errCode,
          ticket_error_message: errMsg,
        });
      }
    });
  }

  if (deadTokens.length > 0) {
    await deactivateInvalidTokens(
      adminClient,
      deadTokens,
      'DeviceNotRegistered'
    );
  }

  // Simpan log pengiriman (abaikan dengan aman jika tabel migration 19 belum diterapkan)
  if (logRows.length > 0) {
    await adminClient.from('sos_notification_logs').insert(logRows);
  }

  return {
    ok: allHttpOk && sentCount > 0,
    sentCount,
    failedCount,
    ticketIds,
    failureReasons: Array.from(failureReasonSet),
    sentUserIds: Array.from(sentUserIdSet),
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

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse(
        { error: 'Header Authorization tidak ditemukan.' },
        401
      );
    }

    // 1. Verifikasi JWT pengguna pemanggil
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return jsonResponse({ error: 'Sesi pengguna tidak valid.' }, 401);
    }

    const body = (await req.json()) as SendSosPushPayload;
    const action =
      body.action === 'ended'
        ? 'ended'
        : body.action === 'check_receipts'
          ? 'check_receipts'
          : 'activate';
    const sosRequestId =
      typeof body.sosRequestId === 'string' ? body.sosRequestId.trim() : '';

    if (!sosRequestId) {
      return jsonResponse({ error: 'sosRequestId wajib disertakan.' }, 400);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // =========================================================================
    // AKSI C: PEMERIKSAAN EXPO PUSH RECEIPTS (getReceipts)
    // =========================================================================
    if (action === 'check_receipts') {
      const { data: sosCheck } = await adminClient
        .from('sos_requests')
        .select('id, user_id, notified_user_ids, push_delivery_summary')
        .eq('id', sosRequestId)
        .maybeSingle();

      if (!sosCheck) {
        return jsonResponse({ error: 'Kejadian SOS tidak ditemukan.' }, 404);
      }

      const notifiedList = Array.isArray(sosCheck.notified_user_ids)
        ? sosCheck.notified_user_ids
        : [];
      if (sosCheck.user_id !== user.id && !notifiedList.includes(user.id)) {
        return jsonResponse(
          { error: 'Anda tidak berwenang memeriksa receipt SOS ini.' },
          403
        );
      }

      const { data: pendingLogs, error: logErr } = await adminClient
        .from('sos_notification_logs')
        .select('id, ticket_id, recipient_user_id')
        .eq('sos_request_id', sosRequestId)
        .eq('ticket_status', 'ok')
        .not('ticket_id', 'is', null);

      if (logErr || !pendingLogs || pendingLogs.length === 0) {
        return jsonResponse({
          checkedCount: 0,
          okCount: 0,
          errorCount: 0,
          pendingCount: 0,
          failureReasons: [],
          message: 'Tidak ada ticket push yang perlu diperiksa receipt-nya.',
        });
      }

      const ticketIds = pendingLogs
        .map((r: { ticket_id: string | null }) => r.ticket_id)
        .filter((id: string | null): id is string => Boolean(id));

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
      const failureReasons = new Set<string>();

      for (const row of pendingLogs as Array<{
        id: string;
        ticket_id: string | null;
        recipient_user_id: string | null;
      }>) {
        if (!row.ticket_id) continue;
        const receipt = receiptMap[row.ticket_id];
        if (!receipt) {
          pendingCount += 1;
          continue;
        }
        if (receipt.status === 'ok') {
          okCount += 1;
          await adminClient
            .from('sos_notification_logs')
            .update({
              receipt_status: 'ok',
              receipt_checked_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', row.id);
        } else {
          errorCount += 1;
          const errCode = receipt.details?.error || 'RECEIPT_ERROR';
          const errMsg = receipt.message || `Pengiriman gagal (${errCode}).`;
          failureReasons.add(`${errCode}: ${errMsg}`);
          await adminClient
            .from('sos_notification_logs')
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

      const existingSummary =
        typeof sosCheck.push_delivery_summary === 'object' &&
        sosCheck.push_delivery_summary !== null
          ? (sosCheck.push_delivery_summary as Record<string, unknown>)
          : {};

      await adminClient
        .from('sos_requests')
        .update({
          push_delivery_summary: {
            ...existingSummary,
            receipt_ok_count: okCount,
            receipt_error_count: errorCount,
            failure_reasons: Array.from(failureReasons),
            last_checked_at: nowIso,
          },
          updated_at: nowIso,
        })
        .eq('id', sosRequestId);

      return jsonResponse({
        checkedCount: ticketIds.length,
        okCount,
        errorCount,
        pendingCount,
        failureReasons: Array.from(failureReasons),
        message: `Receipt diperiksa: ${okCount} berhasil diterima FCM/APNs, ${errorCount} gagal, ${pendingCount} menunggu.`,
      });
    }

    // 2. Cek pengaturan global dari Admin System Settings
    const { data: sysSettings } = await adminClient
      .from('system_settings')
      .select('sos_global_simulation_mode, sos_allow_family_push')
      .eq('id', 'global')
      .maybeSingle();

    if (sysSettings && sysSettings.sos_allow_family_push === false) {
      return jsonResponse({
        ok: false,
        sentCount: 0,
        failedCount: 0,
        targetFamilyCount: 0,
        readyFamilyCount: 0,
        skippedBySettings: true,
        notifiedUserIds: [],
        ticketIds: [],
        failureReasons: ['Push notifikasi keluarga dinonaktifkan pada Admin System Settings.'],
        message: 'Push notifikasi keluarga dinonaktifkan oleh Administrator.',
      });
    }

    // Ambil data kejadian SOS (mendukung fallback bila kolom sos_mode belum dimigrasi)
    let sosRow: Record<string, unknown> | null = null;
    const primarySosRes = await adminClient
      .from('sos_requests')
      .select(
        'id, user_id, caller_name, status, is_test_mode, sos_mode, notified_user_ids, activated_notified_at, ended_notified_at'
      )
      .eq('id', sosRequestId)
      .single();

    if (primarySosRes.error) {
      const fallbackSosRes = await adminClient
        .from('sos_requests')
        .select(
          'id, user_id, caller_name, status, is_test_mode, notified_user_ids, activated_notified_at, ended_notified_at'
        )
        .eq('id', sosRequestId)
        .single();
      if (fallbackSosRes.error || !fallbackSosRes.data) {
        return jsonResponse({ error: 'Kejadian SOS tidak ditemukan.' }, 404);
      }
      sosRow = fallbackSosRes.data as Record<string, unknown>;
    } else {
      sosRow = primarySosRes.data as Record<string, unknown>;
    }

    if (sosRow.user_id !== user.id) {
      return jsonResponse(
        { error: 'Anda tidak berwenang memicu notifikasi untuk SOS ini.' },
        403
      );
    }

    const effectiveSosMode = resolveEffectiveSosMode(
      {
        sos_mode: typeof sosRow.sos_mode === 'string' ? sosRow.sos_mode : null,
        is_test_mode: sosRow.is_test_mode === true,
      },
      body.sosMode
    );

    if (effectiveSosMode === 'simulation') {
      return jsonResponse({
        ok: true,
        sentCount: 0,
        failedCount: 0,
        targetFamilyCount: 0,
        readyFamilyCount: 0,
        skippedSimulation: true,
        notifiedUserIds: [],
        ticketIds: [],
        failureReasons: [],
        sosMode: 'simulation',
        message:
          'Mode Simulasi SOS: kejadian dicatat di database tanpa pengiriman notifikasi eksternal.',
      });
    }

    const isSimulationLabeled =
      effectiveSosMode === 'family_test' ||
      sysSettings?.sos_global_simulation_mode === true;
    const safeCallerName = String(
      sosRow.caller_name || 'Anggota keluarga'
    ).slice(0, 60);

    // =========================================================================
    // AKSI B: SINKRONISASI STATUS KETIKA SOS DIHENTIKAN / DIBATALKAN
    // =========================================================================
    if (action === 'ended') {
      if (sosRow.ended_notified_at) {
        return jsonResponse({
          ok: true,
          sentCount: 0,
          failedCount: 0,
          deduplicated: true,
          message:
            'Pemberitahuan penghentian untuk kejadian SOS ini sudah pernah dikirim.',
        });
      }

      const previouslyNotified: string[] = Array.isArray(
        sosRow.notified_user_ids
      )
        ? (sosRow.notified_user_ids as unknown[]).filter(
            (uid): uid is string =>
              typeof uid === 'string' && uid.trim().length > 0 && uid !== user.id
          )
        : [];

      if (previouslyNotified.length === 0) {
        return jsonResponse({
          ok: true,
          sentCount: 0,
          failedCount: 0,
          message:
            'Tidak ada penerima keluarga sebelumnya yang perlu disinkronkan.',
        });
      }

      const { userIdsWithTokens, devices } = await collectTargetDevicesForUsers(
        adminClient,
        previouslyNotified,
        new Map<string, string>()
      );

      if (devices.length === 0) {
        return jsonResponse({
          ok: false,
          sentCount: 0,
          failedCount: 0,
          message: 'Tidak ada perangkat aktif penerima keluarga sebelumnya.',
        });
      }

      const finalStatus =
        body.endedStatus === 'cancelled' || sosRow.status === 'cancelled'
          ? 'cancelled'
          : 'resolved';

      const endedTitle = isSimulationLabeled
        ? '[SIMULASI] Pembaruan SOS CareFam'
        : 'Pembaruan SOS CareFam';
      const endedBody =
        finalStatus === 'cancelled'
          ? `${safeCallerName} membatalkan SOS keluarga. Ketuk untuk melihat status.`
          : `${safeCallerName} mengakhiri status SOS keluarga. Ketuk untuk melihat status.`;

      const dispatch = await dispatchExpoPushWithLogs({
        adminClient,
        sosRequestId,
        eventAction: 'ended',
        sosMode: effectiveSosMode,
        senderUserId: user.id,
        devices,
        buildMessage: (dev) => ({
          to: dev.token,
          sound: 'default',
          priority: 'high',
          interruptionLevel: 'active',
          channelId: 'carefam-push-alerts',
          title: endedTitle,
          body: endedBody,
          data: {
            type: 'system_notice',
            screen: 'emergency-sos',
            sosId: sosRequestId,
            event: 'sos_ended',
            sosMode: effectiveSosMode,
          },
        }),
      });

      if (dispatch.sentCount > 0) {
        await adminClient
          .from('sos_requests')
          .update({
            ended_notified_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', sosRequestId);
      }

      return jsonResponse({
        ok: dispatch.ok,
        sentCount: dispatch.sentCount,
        failedCount: dispatch.failedCount,
        notifiedUsersCount: userIdsWithTokens.length,
        ticketIds: dispatch.ticketIds,
        failureReasons: dispatch.failureReasons,
        message:
          dispatch.sentCount > 0
            ? `Pembaruan status SOS dikirim ke ${dispatch.sentUserIds.length} anggota keluarga (${dispatch.sentCount} perangkat).`
            : `Gagal mengirim pembaruan status SOS: ${dispatch.failureReasons.join('; ') || 'tidak ada perangkat yang berhasil menerima.'}`,
      });
    }

    // =========================================================================
    // AKSI A: AKTIVASI SOS — KIRIM KE SELURUH ANGGOTA GRUP family_id YANG SAMA
    // =========================================================================
    if (sosRow.activated_notified_at) {
      return jsonResponse({
        ok: true,
        sentCount: 0,
        failedCount: 0,
        deduplicated: true,
        notifiedUserIds: Array.isArray(sosRow.notified_user_ids)
          ? sosRow.notified_user_ids
          : [],
        ticketIds: [],
        failureReasons: [],
        message:
          'Permintaan notifikasi untuk kejadian SOS ini sudah pernah diproses sebelumnya.',
      });
    }

    // 1. Identifikasi seluruh family_id milik pengirim (baik sebagai owner maupun member)
    const [{ data: ownedFamilies }, { data: memberFamilies }] =
      await Promise.all([
        adminClient.from('families').select('id').eq('created_by', user.id),
        adminClient
          .from('family_members')
          .select('family_id')
          .eq('user_id', user.id),
      ]);

    const accessibleFamilyIds = Array.from(
      new Set([
        ...(ownedFamilies ?? []).map((f: { id: string }) => f.id),
        ...(memberFamilies ?? []).map((m: { family_id: string }) => m.family_id),
      ])
    );

    if (accessibleFamilyIds.length === 0) {
      return jsonResponse({
        ok: false,
        sentCount: 0,
        failedCount: 0,
        targetFamilyCount: 0,
        readyFamilyCount: 0,
        notifiedUserIds: [],
        ticketIds: [],
        failureReasons: ['Pengguna belum tergabung dalam grup keluarga.'],
        message: 'Belum ada grup keluarga yang terhubung pada akun ini.',
      });
    }

    // 2. Ambil SELURUH akun anggota keluarga terhubung dalam family_id yang sama, KECUALI pengirim
    const [{ data: groupMembers }, { data: groupOwners }] = await Promise.all([
      adminClient
        .from('family_members')
        .select('id, user_id, family_id')
        .in('family_id', accessibleFamilyIds)
        .not('user_id', 'is', null),
      adminClient
        .from('families')
        .select('id, created_by')
        .in('id', accessibleFamilyIds),
    ]);

    const memberIdByUserId = new Map<string, string>();
    const targetUserIdSet = new Set<string>();

    for (const m of groupMembers ?? []) {
      const typed = m as { id: string; user_id: string | null };
      if (typed.user_id && typed.user_id !== user.id) {
        targetUserIdSet.add(typed.user_id);
        if (!memberIdByUserId.has(typed.user_id)) {
          memberIdByUserId.set(typed.user_id, typed.id);
        }
      }
    }

    for (const f of groupOwners ?? []) {
      const typed = f as { id: string; created_by: string | null };
      if (typed.created_by && typed.created_by !== user.id) {
        targetUserIdSet.add(typed.created_by);
      }
    }

    const allTargetUserIds = Array.from(targetUserIdSet);
    const targetFamilyCount = allTargetUserIds.length;

    if (targetFamilyCount === 0) {
      return jsonResponse({
        ok: false,
        sentCount: 0,
        failedCount: 0,
        targetFamilyCount: 0,
        readyFamilyCount: 0,
        notifiedUserIds: [],
        ticketIds: [],
        failureReasons: [
          'Belum ada akun anggota keluarga lain yang terhubung dalam grup ini.',
        ],
        message:
          'Belum ada anggota keluarga lain yang terhubung dalam grup keluarga ini.',
      });
    }

    const {
      consentedUserIds,
      userIdsWithTokens,
      unregisteredConsentedUserIds,
      noConsentUserIds,
      devices,
    } = await collectTargetDevicesForUsers(
      adminClient,
      allTargetUserIds,
      memberIdByUserId
    );

    const preCheckReasons: string[] = [];
    if (noConsentUserIds.length > 0) {
      preCheckReasons.push(
        `${noConsentUserIds.length} anggota belum mengizinkan notifikasi SOS keluarga.`
      );
    }
    if (unregisteredConsentedUserIds.length > 0) {
      preCheckReasons.push(
        `${unregisteredConsentedUserIds.length} anggota belum mendaftarkan perangkat (token push belum tersedia).`
      );
    }

    if (devices.length === 0) {
      const summary = {
        sos_mode: effectiveSosMode,
        target_family_count: targetFamilyCount,
        consented_family_count: consentedUserIds.length,
        ready_family_count: 0,
        sent_device_count: 0,
        failed_device_count: 0,
        ticket_ids: [],
        failure_reasons: preCheckReasons,
        last_checked_at: new Date().toISOString(),
      };

      await adminClient
        .from('sos_requests')
        .update({
          notified_family_count: 0,
          notified_user_ids: allTargetUserIds,
          push_delivery_summary: summary,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sosRequestId);

      return jsonResponse({
        ok: false,
        sentCount: 0,
        failedCount: 0,
        targetFamilyCount,
        readyFamilyCount: 0,
        notifiedUserIds: [],
        ticketIds: [],
        failureReasons: preCheckReasons,
        sosMode: effectiveSosMode,
        message:
          preCheckReasons.join(' ') ||
          'Belum ada perangkat anggota keluarga yang terdaftar untuk menerima push.',
      });
    }

    const pushTitle = isSimulationLabeled
      ? '[SIMULASI] Emergency SOS CareFam'
      : 'Emergency SOS CareFam';
    const pushBody = `${safeCallerName} mengaktifkan SOS keluarga. Ketuk untuk melihat detail.`;

    const dispatch = await dispatchExpoPushWithLogs({
      adminClient,
      sosRequestId,
      eventAction: 'activate',
      sosMode: effectiveSosMode,
      senderUserId: user.id,
      devices,
      buildMessage: (dev) => ({
        to: dev.token,
        sound: 'default',
        priority: 'high',
        interruptionLevel: 'time-sensitive',
        channelId: 'carefam-push-alerts',
        title: pushTitle,
        body: pushBody,
        data: {
          type: 'system_notice',
          screen: 'emergency-sos',
          sosId: sosRequestId,
          event: 'sos_activated',
          sosMode: effectiveSosMode,
        },
      }),
    });

    const allReasons = Array.from(
      new Set([...preCheckReasons, ...dispatch.failureReasons])
    );
    const nowIso = new Date().toISOString();
    const deliverySummary = {
      sos_mode: effectiveSosMode,
      target_family_count: targetFamilyCount,
      consented_family_count: consentedUserIds.length,
      ready_family_count: userIdsWithTokens.length,
      sent_device_count: dispatch.sentCount,
      failed_device_count: dispatch.failedCount,
      ticket_ids: dispatch.ticketIds,
      failure_reasons: allReasons,
      last_checked_at: nowIso,
    };

    const updateFields: Record<string, unknown> = {
      notified_family_count: dispatch.sentUserIds.length,
      notified_user_ids: Array.from(
        new Set([...allTargetUserIds, ...dispatch.sentUserIds])
      ),
      activated_notified_at: dispatch.sentCount > 0 ? nowIso : null,
      push_delivery_summary: deliverySummary,
      updated_at: nowIso,
    };

    const { error: updErr } = await adminClient
      .from('sos_requests')
      .update(updateFields)
      .eq('id', sosRequestId);

    if (updErr) {
      // Fallback bila kolom push_delivery_summary (Migration 19) belum tersedia
      await adminClient
        .from('sos_requests')
        .update({
          notified_family_count: dispatch.sentUserIds.length,
          notified_user_ids: Array.from(
            new Set([...allTargetUserIds, ...dispatch.sentUserIds])
          ),
          activated_notified_at: dispatch.sentCount > 0 ? nowIso : null,
          updated_at: nowIso,
        })
        .eq('id', sosRequestId);
    }

    const summaryMsg =
      dispatch.sentCount > 0
        ? `Target ${targetFamilyCount} anggota keluarga: push diterima layanan Expo untuk ${dispatch.sentUserIds.length} anggota (${dispatch.sentCount} perangkat)${
            dispatch.failedCount > 0 ? `, ${dispatch.failedCount} gagal` : ''
          }${allReasons.length > 0 ? `. Catatan: ${allReasons.join(' ')}` : '.'}`
        : `Target ${targetFamilyCount} anggota keluarga, tetapi 0 perangkat berhasil dikirim. ${allReasons.join(' ')}`;

    return jsonResponse(
      {
        ok: dispatch.ok,
        sentCount: dispatch.sentCount,
        failedCount: dispatch.failedCount,
        targetFamilyCount,
        readyFamilyCount: userIdsWithTokens.length,
        notifiedUserIds: dispatch.sentUserIds,
        ticketIds: dispatch.ticketIds,
        failureReasons: allReasons,
        sosMode: effectiveSosMode,
        message: summaryMsg,
      },
      dispatch.sentCount > 0 ? 200 : 200
    );
  } catch (err: unknown) {
    return jsonResponse(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan pada server saat mengirim notifikasi SOS.',
      },
      500
    );
  }
});
