// Supabase Edge Function: send-sos-family-push
// Mendukung dua aksi terverifikasi:
// 1. action = 'activate' (default): Mengirim notifikasi push SOS ke seluruh perangkat aktif
//    anggota keluarga terverifikasi yang memiliki user_id tertaut, persetujuan opt-in, dan token valid.
// 2. action = 'ended': Mengirim pembaruan bahwa pengguna telah mengakhiri/membatalkan status SOS
//    kepada anggota keluarga yang sebelumnya menerima peringatan sungguhan — TANPA mengklaim
//    pengguna sudah aman secara medis.
//
// Aturan keamanan & privasi:
// - SUPABASE_SERVICE_ROLE_KEY hanya dibaca dari environment server Deno.
// - Mematuhi pengaturan global `public.system_settings` (`sos_global_simulation_mode`, `sos_allow_family_push`).
// - Menolak pengiriman apabila sos_requests.is_test_mode = true.
// - Isi notifikasi lock-screen ringkas tanpa catatan klinis sensitif maupun koordinat GPS.
// - Menangani token kedaluwarsa (DeviceNotRegistered) secara otomatis.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface SendSosPushPayload {
  action?: 'activate' | 'ended';
  sosRequestId?: string;
  recipientMemberIds?: string[];
  endedStatus?: 'resolved' | 'cancelled';
}

interface ExpoPushTicket {
  status?: 'ok' | 'error';
  details?: { error?: string };
}

const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';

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

async function collectActiveTokensForUsers(
  adminClient: ReturnType<typeof createClient>,
  userIds: string[]
): Promise<{ userIdsWithTokens: string[]; tokens: string[] }> {
  if (userIds.length === 0) {
    return { userIdsWithTokens: [], tokens: [] };
  }

  const { data: prefRows } = await adminClient
    .from('user_notification_preferences')
    .select('user_id, expo_push_token, sos_notifications_consent')
    .in('user_id', userIds)
    .eq('sos_notifications_consent', true);

  const consentedRows = prefRows ?? [];
  const consentedUserIds = consentedRows.map(
    (r: { user_id: string }) => r.user_id
  );
  if (consentedUserIds.length === 0) {
    return { userIdsWithTokens: [], tokens: [] };
  }

  const { data: multiTokenRows } = await adminClient
    .from('user_push_tokens')
    .select('user_id, expo_push_token')
    .in('user_id', consentedUserIds)
    .eq('is_active', true);

  const tokenSet = new Set<string>();
  const userSet = new Set<string>();

  for (const row of multiTokenRows ?? []) {
    const typed = row as { user_id: string; expo_push_token: string | null };
    if (
      typeof typed.expo_push_token === 'string' &&
      typed.expo_push_token.startsWith('ExponentPushToken[')
    ) {
      tokenSet.add(typed.expo_push_token);
      userSet.add(typed.user_id);
    }
  }

  for (const row of consentedRows) {
    const typed = row as { user_id: string; expo_push_token: string | null };
    if (
      typeof typed.expo_push_token === 'string' &&
      typed.expo_push_token.startsWith('ExponentPushToken[')
    ) {
      tokenSet.add(typed.expo_push_token);
      userSet.add(typed.user_id);
    }
  }

  return {
    userIdsWithTokens: Array.from(userSet),
    tokens: Array.from(tokenSet),
  };
}

async function sendExpoPushAndCleanTokens(
  adminClient: ReturnType<typeof createClient>,
  tokens: string[],
  buildMessage: (token: string) => Record<string, unknown>
): Promise<{ sentCount: number; ok: boolean }> {
  let sentCount = 0;
  let allRequestsOk = true;
  const deadTokens: string[] = [];

  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const messages = batch.map(buildMessage);

    const pushRes = await fetch(EXPO_PUSH_ENDPOINT, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });

    if (!pushRes.ok) {
      allRequestsOk = false;
      continue;
    }

    const pushJson = (await pushRes.json()) as { data?: ExpoPushTicket[] };
    const tickets = Array.isArray(pushJson.data) ? pushJson.data : [];

    tickets.forEach((ticket, idx) => {
      if (ticket.status === 'ok') {
        sentCount += 1;
      } else if (ticket.details?.error === 'DeviceNotRegistered') {
        const deadToken = batch[idx];
        if (deadToken) deadTokens.push(deadToken);
      }
    });
  }

  if (deadTokens.length > 0) {
    await adminClient
      .from('user_push_tokens')
      .update({
        is_active: false,
        last_error: 'DeviceNotRegistered',
        updated_at: new Date().toISOString(),
      })
      .in('expo_push_token', deadTokens);
  }

  return { sentCount, ok: allRequestsOk };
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
    const action = body.action === 'ended' ? 'ended' : 'activate';
    const sosRequestId =
      typeof body.sosRequestId === 'string' ? body.sosRequestId.trim() : '';

    if (!sosRequestId) {
      return jsonResponse({ error: 'sosRequestId wajib disertakan.' }, 400);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // 2. Cek pengaturan global dari Admin System Settings
    const { data: sysSettings } = await adminClient
      .from('system_settings')
      .select('sos_global_simulation_mode, sos_allow_family_push')
      .eq('id', 'global')
      .maybeSingle();

    if (
      sysSettings &&
      (sysSettings.sos_global_simulation_mode === true ||
        sysSettings.sos_allow_family_push === false)
    ) {
      return jsonResponse({
        sentCount: 0,
        skippedBySettings: true,
        message:
          'Mode Simulasi Global aktif atau push keluarga dinonaktifkan pada System Settings.',
      });
    }

    const { data: sosRow, error: sosErr } = await adminClient
      .from('sos_requests')
      .select(
        'id, user_id, caller_name, status, is_test_mode, notified_user_ids'
      )
      .eq('id', sosRequestId)
      .single();

    if (sosErr || !sosRow) {
      return jsonResponse({ error: 'Kejadian SOS tidak ditemukan.' }, 404);
    }

    if (sosRow.user_id !== user.id) {
      return jsonResponse(
        { error: 'Anda tidak berwenang memicu notifikasi untuk SOS ini.' },
        403
      );
    }

    if (sosRow.is_test_mode === true) {
      return jsonResponse({
        sentCount: 0,
        skippedTestMode: true,
        message:
          'Mode Pengujian aktif: tidak ada notifikasi push nyata yang dikirim.',
      });
    }

    const safeCallerName = String(
      sosRow.caller_name || 'Anggota keluarga'
    ).slice(0, 60);

    // =========================================================================
    // AKSI B: PEMBERITAHUAN PENGHENTIAN SOS KE KELUARGA YANG SEBELUMNYA DIKABARI
    // =========================================================================
    if (action === 'ended') {
      const previouslyNotified: string[] = Array.isArray(
        sosRow.notified_user_ids
      )
        ? sosRow.notified_user_ids.filter(
            (uid: unknown): uid is string =>
              typeof uid === 'string' && uid.trim().length > 0 && uid !== user.id
          )
        : [];

      if (previouslyNotified.length === 0) {
        return jsonResponse({
          sentCount: 0,
          message:
            'Tidak ada penerima keluarga sebelumnya yang perlu dikabari.',
        });
      }

      const { userIdsWithTokens, tokens } = await collectActiveTokensForUsers(
        adminClient,
        previouslyNotified
      );

      if (tokens.length === 0) {
        return jsonResponse({
          sentCount: 0,
          message:
            'Token push penerima keluarga sebelumnya tidak lagi aktif.',
        });
      }

      const finalStatus =
        body.endedStatus === 'cancelled' || sosRow.status === 'cancelled'
          ? 'cancelled'
          : 'resolved';

      const endedBody =
        finalStatus === 'cancelled'
          ? `${safeCallerName} membatalkan sinyal Emergency SOS di CareFam. Silakan tetap konfirmasi kondisi secara langsung bila perlu.`
          : `${safeCallerName} telah mengakhiri status Emergency SOS di CareFam. Silakan tetap pastikan kondisi secara langsung bila perlu.`;

      const dispatch = await sendExpoPushAndCleanTokens(
        adminClient,
        tokens,
        (token) => ({
          to: token,
          sound: 'default',
          priority: 'high',
          channelId: 'carefam-push-alerts',
          title: 'Pembaruan Status SOS Keluarga',
          body: endedBody,
          data: {
            type: 'system_notice',
            screen: 'emergency-sos',
            sosId: sosRequestId,
            event: 'sos_ended',
          },
        })
      );

      if (!dispatch.ok) {
        return jsonResponse(
          {
            sentCount: dispatch.sentCount,
            error: 'Expo Push API mengembalikan respons non-2xx.',
          },
          502
        );
      }

      return jsonResponse({
        sentCount: dispatch.sentCount,
        notifiedUsersCount: userIdsWithTokens.length,
        message: `Pemberitahuan penghentian SOS dikirim ke ${userIdsWithTokens.length} anggota keluarga (${dispatch.sentCount} perangkat).`,
      });
    }

    // =========================================================================
    // AKSI A: PEMBERITAHUAN AKTIVASI SOS KE KELUARGA TERVERIFIKASI
    // =========================================================================
    const recipientMemberIds = Array.isArray(body.recipientMemberIds)
      ? body.recipientMemberIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        )
      : [];

    if (recipientMemberIds.length === 0) {
      return jsonResponse({
        sentCount: 0,
        notifiedUserIds: [],
        message: 'Tidak ada penerima keluarga yang dipilih.',
      });
    }

    // Kumpulkan semua family_id di mana pengguna adalah kepala keluarga ATAU anggota tertaut
    const [{ data: ownedFamilies }, { data: memberFamilies }] = await Promise.all([
      adminClient.from('families').select('id').eq('created_by', user.id),
      adminClient.from('family_members').select('family_id').eq('user_id', user.id),
    ]);

    const accessibleFamilyIds = Array.from(
      new Set([
        ...(ownedFamilies ?? []).map((f: { id: string }) => f.id),
        ...(memberFamilies ?? []).map((m: { family_id: string }) => m.family_id),
      ])
    );

    if (accessibleFamilyIds.length === 0) {
      return jsonResponse({
        sentCount: 0,
        notifiedUserIds: [],
        message: 'Data grup keluarga pengguna tidak ditemukan.',
      });
    }

    const { data: members } = await adminClient
      .from('family_members')
      .select('id, user_id, name')
      .in('id', recipientMemberIds)
      .in('family_id', accessibleFamilyIds)
      .not('user_id', 'is', null);

    const verifiedUserIds = Array.from(
      new Set(
        (members ?? [])
          .map((m: { user_id: string | null }) => m.user_id)
          .filter(
            (uid: string | null): uid is string =>
              Boolean(uid) && uid !== user.id
          )
      )
    );

    if (verifiedUserIds.length === 0) {
      return jsonResponse({
        sentCount: 0,
        notifiedUserIds: [],
        message:
          'Tidak ada anggota keluarga terpilih yang tertaut dengan akun CareFam terverifikasi.',
      });
    }

    const { userIdsWithTokens, tokens } = await collectActiveTokensForUsers(
      adminClient,
      verifiedUserIds
    );

    if (tokens.length === 0) {
      return jsonResponse({
        sentCount: 0,
        notifiedUserIds: [],
        message:
          'Belum ada penerima keluarga terverifikasi yang mengaktifkan persetujuan & token push.',
      });
    }

    const dispatch = await sendExpoPushAndCleanTokens(
      adminClient,
      tokens,
      (token) => ({
        to: token,
        sound: 'default',
        priority: 'high',
        channelId: 'carefam-push-alerts',
        title: 'Peringatan Darurat Keluarga',
        body: `${safeCallerName} mengaktifkan Emergency SOS di CareFam. Buka aplikasi untuk melihat detail dan merespons.`,
        data: {
          type: 'system_notice',
          screen: 'emergency-sos',
          sosId: sosRequestId,
          event: 'sos_activated',
        },
      })
    );

    await adminClient
      .from('sos_requests')
      .update({
        notified_family_count: userIdsWithTokens.length,
        notified_user_ids: userIdsWithTokens,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sosRequestId);

    if (!dispatch.ok) {
      return jsonResponse(
        {
          sentCount: dispatch.sentCount,
          notifiedUserIds: userIdsWithTokens,
          error: 'Expo Push API mengembalikan respons non-2xx.',
        },
        502
      );
    }

    return jsonResponse({
      sentCount: dispatch.sentCount,
      notifiedUserIds: userIdsWithTokens,
      message: `Notifikasi SOS dikirim ke ${userIdsWithTokens.length} anggota keluarga (${dispatch.sentCount} perangkat).`,
    });
  } catch (err: unknown) {
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan pada server saat mengirim notifikasi SOS.',
      },
      500
    );
  }
});
