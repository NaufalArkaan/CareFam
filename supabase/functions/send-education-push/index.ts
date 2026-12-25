// Supabase Edge Function: send-education-push
// Mengirimkan notifikasi push ke pengguna yang mengaktifkan `education_updates_enabled`
// ketika Administrator menerbitkan artikel kesehatan baru.
//
// Keamanan & Privasi:
// - Hanya Administrator (profiles.role = 'admin') yang berhak memicu siaran.
// - SUPABASE_SERVICE_ROLE_KEY hanya dibaca dari environment server Deno.
// - Mematuhi pengaturan global pada public.system_settings.
// - Menangani token kedaluwarsa (DeviceNotRegistered) agar tidak mengirim berulang.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface SendEducationPushPayload {
  articleId?: string;
  title?: string;
  category?: string;
}

interface ExpoPushTicket {
  status?: 'ok' | 'error';
  message?: string;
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

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // 2. Pastikan pemanggil berstatus Administrator
    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (callerProfile?.role !== 'admin') {
      return jsonResponse(
        { error: 'Hanya Administrator yang dapat menyiarkan notifikasi artikel.' },
        403
      );
    }

    const body = (await req.json()) as SendEducationPushPayload;
    const articleId =
      typeof body.articleId === 'string' ? body.articleId.trim() : '';

    if (!articleId) {
      return jsonResponse({ error: 'articleId wajib disertakan.' }, 400);
    }

    // 3. Evaluasi pengaturan sistem global
    const { data: sysSettings } = await adminClient
      .from('system_settings')
      .select('system_notifications_enabled, education_push_enabled')
      .eq('id', 'global')
      .maybeSingle();

    if (
      sysSettings &&
      (sysSettings.system_notifications_enabled === false ||
        sysSettings.education_push_enabled === false)
    ) {
      return jsonResponse({
        sentCount: 0,
        skippedBySettings: true,
        message: 'Siaran notifikasi edukasi dinonaktifkan pada System Settings.',
      });
    }

    // 4. Validasi artikel berstatus published
    const { data: articleRow } = await adminClient
      .from('health_education')
      .select('id, title, category, status')
      .eq('id', articleId)
      .maybeSingle();

    if (!articleRow || articleRow.status !== 'published') {
      return jsonResponse({
        sentCount: 0,
        message: 'Artikel tidak berstatus published; notifikasi tidak dikirim.',
      });
    }

    // 5. Ambil user yang mengaktifkan preferensi edukasi
    const { data: prefRows } = await adminClient
      .from('user_notification_preferences')
      .select('user_id, expo_push_token')
      .eq('education_updates_enabled', true);

    const eligiblePrefs = prefRows ?? [];
    if (eligiblePrefs.length === 0) {
      return jsonResponse({
        sentCount: 0,
        message: 'Belum ada pengguna yang mengaktifkan notifikasi edukasi.',
      });
    }

    const eligibleUserIds = eligiblePrefs.map(
      (p: { user_id: string }) => p.user_id
    );

    // 6. Kumpulkan token aktif dari user_push_tokens (multi-device) + fallback kolom legacy
    const { data: multiTokens } = await adminClient
      .from('user_push_tokens')
      .select('expo_push_token')
      .in('user_id', eligibleUserIds)
      .eq('is_active', true);

    const tokenSet = new Set<string>();
    for (const row of multiTokens ?? []) {
      const token = (row as { expo_push_token?: string | null }).expo_push_token;
      if (typeof token === 'string' && token.startsWith('ExponentPushToken[')) {
        tokenSet.add(token);
      }
    }
    for (const pref of eligiblePrefs) {
      const token = (pref as { expo_push_token?: string | null }).expo_push_token;
      if (typeof token === 'string' && token.startsWith('ExponentPushToken[')) {
        tokenSet.add(token);
      }
    }

    const tokens = Array.from(tokenSet);
    if (tokens.length === 0) {
      return jsonResponse({
        sentCount: 0,
        message: 'Tidak ada ExpoPushToken aktif pada pengguna yang berlangganan.',
      });
    }

    const cleanTitle = String(articleRow.title || body.title || 'Artikel Kesehatan Baru').slice(0, 90);
    const cleanCategory = String(articleRow.category || body.category || 'Edukasi').slice(0, 40);

    let sentCount = 0;
    const expiredTokens: string[] = [];

    // 7. Kirim per batch 100 token ke Expo Push API
    for (let i = 0; i < tokens.length; i += 100) {
      const batch = tokens.slice(i, i + 100);
      const messages = batch.map((token) => ({
        to: token,
        sound: 'default',
        priority: 'default',
        channelId: 'carefam-push-alerts',
        title: `Edukasi Baru • ${cleanCategory}`,
        body: cleanTitle,
        data: {
          type: 'education_update',
          screen: 'education-detail',
          articleId,
        },
      }));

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
        continue;
      }

      const pushJson = (await pushRes.json()) as { data?: ExpoPushTicket[] };
      const tickets = Array.isArray(pushJson.data) ? pushJson.data : [];

      tickets.forEach((ticket, idx) => {
        if (ticket.status === 'ok') {
          sentCount += 1;
        } else if (ticket.details?.error === 'DeviceNotRegistered') {
          const deadToken = batch[idx];
          if (deadToken) expiredTokens.push(deadToken);
        }
      });
    }

    // 8. Nonaktifkan token kedaluwarsa secara otomatis
    if (expiredTokens.length > 0) {
      await adminClient
        .from('user_push_tokens')
        .update({
          is_active: false,
          last_error: 'DeviceNotRegistered',
          updated_at: new Date().toISOString(),
        })
        .in('expo_push_token', expiredTokens);
    }

    return jsonResponse({
      sentCount,
      expiredCleaned: expiredTokens.length,
      message: `Notifikasi artikel dikirim ke ${sentCount} perangkat terdaftar.`,
    });
  } catch (err: unknown) {
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Kesalahan server saat mengirim notifikasi edukasi.',
      },
      500
    );
  }
});
