// Supabase Edge Function: send-sos-family-push
// Mendukung dua aksi terverifikasi:
// 1. action = 'activate' (default): Mengirim notifikasi push SOS ke anggota keluarga terverifikasi
//    yang memiliki user_id tertaut, persetujuan opt-in, dan ExponentPushToken valid.
// 2. action = 'ended': Mengirim pembaruan bahwa pengguna telah mengakhiri/membatalkan status SOS
//    kepada anggota keluarga yang sebelumnya menerima peringatan sungguhan — TANPA mengklaim
//    pengguna sudah aman secara medis.
//
// Aturan keamanan & privasi:
// - SUPABASE_SERVICE_ROLE_KEY hanya dibaca dari environment server Deno.
// - Menolak pengiriman apabila sos_requests.is_test_mode = true.
// - Isi notifikasi lock-screen ringkas tanpa catatan klinis sensitif maupun koordinat GPS.
// - Tidak pernah menghubungi rumah sakit, ambulans, atau layanan darurat eksternal.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface SendSosPushPayload {
  action?: 'activate' | 'ended';
  sosRequestId?: string;
  recipientMemberIds?: string[];
  endedStatus?: 'resolved' | 'cancelled';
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

    // 2. Service role hanya digunakan di sisi server
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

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

      const { data: prefRows } = await adminClient
        .from('user_notification_preferences')
        .select('user_id, expo_push_token, sos_notifications_consent')
        .in('user_id', previouslyNotified)
        .eq('sos_notifications_consent', true)
        .not('expo_push_token', 'is', null);

      const validTargets = (prefRows ?? []).filter(
        (row: { user_id: string; expo_push_token: string | null }) =>
          typeof row.expo_push_token === 'string' &&
          row.expo_push_token.startsWith('ExponentPushToken[')
      );

      if (validTargets.length === 0) {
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

      // Pesan jujur: TIDAK mengklaim pengguna sudah aman secara medis hanya karena tombol STOP ditekan
      const endedBody =
        finalStatus === 'cancelled'
          ? `${safeCallerName} membatalkan sinyal Emergency SOS di CareFam. Silakan tetap konfirmasi kondisi secara langsung bila perlu.`
          : `${safeCallerName} telah mengakhiri status Emergency SOS di CareFam. Silakan tetap pastikan kondisi secara langsung bila perlu.`;

      const messages = validTargets.map(
        (target: { user_id: string; expo_push_token: string }) => ({
          to: target.expo_push_token,
          sound: 'default',
          priority: 'high',
          channelId: 'carefam-reminders',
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
        return jsonResponse(
          {
            sentCount: 0,
            error: 'Expo Push API mengembalikan respons non-2xx.',
          },
          502
        );
      }

      return jsonResponse({
        sentCount: validTargets.length,
        message: `Pemberitahuan penghentian SOS dikirim ke ${validTargets.length} anggota keluarga.`,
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

    const { data: userFamilies } = await adminClient
      .from('families')
      .select('id')
      .eq('created_by', user.id);

    const ownedFamilyIds = (userFamilies ?? []).map(
      (f: { id: string }) => f.id
    );
    if (ownedFamilyIds.length === 0) {
      return jsonResponse({
        sentCount: 0,
        notifiedUserIds: [],
        message: 'Data keluarga pengguna tidak ditemukan.',
      });
    }

    const { data: members } = await adminClient
      .from('family_members')
      .select('id, user_id, name')
      .in('id', recipientMemberIds)
      .in('family_id', ownedFamilyIds)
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

    const { data: prefRows } = await adminClient
      .from('user_notification_preferences')
      .select('user_id, expo_push_token, sos_notifications_consent')
      .in('user_id', verifiedUserIds)
      .eq('sos_notifications_consent', true)
      .not('expo_push_token', 'is', null);

    const validTargets = (prefRows ?? []).filter(
      (row: { user_id: string; expo_push_token: string | null }) =>
        typeof row.expo_push_token === 'string' &&
        row.expo_push_token.startsWith('ExponentPushToken[')
    );

    if (validTargets.length === 0) {
      return jsonResponse({
        sentCount: 0,
        notifiedUserIds: [],
        message:
          'Belum ada penerima keluarga terverifikasi yang mengaktifkan persetujuan & token push.',
      });
    }

    const messages = validTargets.map(
      (target: { user_id: string; expo_push_token: string }) => ({
        to: target.expo_push_token,
        sound: 'default',
        priority: 'high',
        channelId: 'carefam-reminders',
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

    const pushResponse = await fetch(EXPO_PUSH_ENDPOINT, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });

    const notifiedUserIds = validTargets.map(
      (t: { user_id: string }) => t.user_id
    );

    await adminClient
      .from('sos_requests')
      .update({
        notified_family_count: notifiedUserIds.length,
        notified_user_ids: notifiedUserIds,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sosRequestId);

    if (!pushResponse.ok) {
      return jsonResponse(
        {
          sentCount: 0,
          notifiedUserIds,
          error: 'Expo Push API mengembalikan respons non-2xx.',
        },
        502
      );
    }

    return jsonResponse({
      sentCount: notifiedUserIds.length,
      notifiedUserIds,
      message: `Notifikasi SOS dikirim ke ${notifiedUserIds.length} akun keluarga terverifikasi.`,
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
