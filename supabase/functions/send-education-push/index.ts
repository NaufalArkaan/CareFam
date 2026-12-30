// Supabase Edge Function: send-education-push
// Mengirimkan notifikasi remote push kepada pengguna CareFam (non-admin) yang memiliki
// token perangkat aktif dan tidak menonaktifkan preferensi edukasi (`education_updates_enabled`)
// ketika Administrator menerbitkan artikel kesehatan baru.
//
// Keamanan, Privasi, & Anti-Duplikasi:
// - Hanya Administrator (profiles.role = 'admin') yang berhak memicu siaran.
// - SUPABASE_SERVICE_ROLE_KEY hanya dibaca dari environment server Deno.
// - Mematuhi pengaturan global pada public.system_settings.
// - Mencegah pengiriman duplikat pada artikel yang sama melalui kolom `push_notified_at`.
// - Menggunakan channel khusus `carefam-education` (terpisah dari channel SOS `carefam-push-alerts`).
// - Menangani token kedaluwarsa (`DeviceNotRegistered`) di `user_push_tokens` dan kolom legacy.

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
const HEALTH_EDUCATION_CHANNEL_ID = 'carefam-education';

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

    // 4. Validasi artikel berstatus published & cek anti-duplikasi push_notified_at
    let articleRow: {
      id: string;
      title: string;
      category: string;
      status: string;
      push_notified_at?: string | null;
    } | null = null;
    let hasPushNotifiedColumn = true;

    const primaryArticleRes = await adminClient
      .from('health_education')
      .select('id, title, category, status, push_notified_at')
      .eq('id', articleId)
      .maybeSingle();

    if (primaryArticleRes.error) {
      hasPushNotifiedColumn = false;
      const fallbackArticleRes = await adminClient
        .from('health_education')
        .select('id, title, category, status')
        .eq('id', articleId)
        .maybeSingle();
      articleRow = fallbackArticleRes.data as typeof articleRow;
    } else {
      articleRow = primaryArticleRes.data as typeof articleRow;
    }

    if (!articleRow || articleRow.status !== 'published') {
      return jsonResponse({
        sentCount: 0,
        message: 'Artikel tidak berstatus published; notifikasi tidak dikirim.',
      });
    }

    if (hasPushNotifiedColumn && articleRow.push_notified_at) {
      return jsonResponse({
        sentCount: 0,
        deduplicated: true,
        message: 'Notifikasi untuk artikel ini sudah pernah dikirim sebelumnya.',
      });
    }

    // 5. Kumpulkan SELURUH token perangkat aktif dari `user_push_tokens` dan kolom legacy
    //    `user_notification_preferences.expo_push_token`, sehingga pengguna yang belum pernah
    //    membuka Pengaturan Notifikasi tetap termasuk (default `education_updates_enabled = true`).
    const [{ data: multiTokens }, { data: allPrefs }, { data: adminProfiles }] =
      await Promise.all([
        adminClient
          .from('user_push_tokens')
          .select('user_id, expo_push_token')
          .eq('is_active', true),
        adminClient
          .from('user_notification_preferences')
          .select('user_id, education_updates_enabled, expo_push_token'),
        adminClient
          .from('profiles')
          .select('id')
          .eq('role', 'admin'),
      ]);

    const excludedUserIds = new Set<string>([user.id]);
    for (const row of adminProfiles ?? []) {
      const adminId = (row as { id?: unknown }).id;
      if (typeof adminId === 'string' && adminId.trim()) {
        excludedUserIds.add(adminId);
      }
    }

    const optedOutUserIds = new Set<string>();
    for (const pref of allPrefs ?? []) {
      const typed = pref as {
        user_id?: string;
        education_updates_enabled?: boolean | null;
      };
      if (typed.user_id && typed.education_updates_enabled === false) {
        optedOutUserIds.add(typed.user_id);
      }
    }

    const tokenSet = new Set<string>();
    const eligibleRecipientUserIds = new Set<string>();

    for (const row of multiTokens ?? []) {
      const typed = row as {
        user_id?: string | null;
        expo_push_token?: string | null;
      };
      if (
        !typed.user_id ||
        excludedUserIds.has(typed.user_id) ||
        optedOutUserIds.has(typed.user_id)
      ) {
        continue;
      }
      if (
        typeof typed.expo_push_token === 'string' &&
        typed.expo_push_token.startsWith('ExponentPushToken[')
      ) {
        tokenSet.add(typed.expo_push_token);
        eligibleRecipientUserIds.add(typed.user_id);
      }
    }

    for (const pref of allPrefs ?? []) {
      const typed = pref as {
        user_id?: string | null;
        expo_push_token?: string | null;
        education_updates_enabled?: boolean | null;
      };
      if (
        !typed.user_id ||
        excludedUserIds.has(typed.user_id) ||
        typed.education_updates_enabled === false
      ) {
        continue;
      }
      if (
        typeof typed.expo_push_token === 'string' &&
        typed.expo_push_token.startsWith('ExponentPushToken[')
      ) {
        tokenSet.add(typed.expo_push_token);
        eligibleRecipientUserIds.add(typed.user_id);
      }
    }

    const tokens = Array.from(tokenSet);
    if (tokens.length === 0) {
      return jsonResponse({
        sentCount: 0,
        recipientUserCount: 0,
        message:
          'Belum ada perangkat pengguna aktif yang terdaftar untuk menerima notifikasi edukasi.',
      });
    }

    const cleanTitle = String(
      articleRow.title || body.title || 'Artikel Kesehatan Baru'
    ).slice(0, 90);
    const cleanCategory = String(
      articleRow.category || body.category || 'Edukasi'
    ).slice(0, 40);

    let sentCount = 0;
    let failedCount = 0;
    const expiredTokens: string[] = [];

    // 6. Kirim per batch 100 token ke Expo Push API menggunakan channel khusus Edukasi
    for (let i = 0; i < tokens.length; i += 100) {
      const batch = tokens.slice(i, i + 100);
      const messages = batch.map((token) => ({
        to: token,
        sound: 'default',
        priority: 'high',
        interruptionLevel: 'active',
        channelId: HEALTH_EDUCATION_CHANNEL_ID,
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
        failedCount += batch.length;
        continue;
      }

      const pushJson = (await pushRes.json()) as { data?: ExpoPushTicket[] };
      const tickets = Array.isArray(pushJson.data) ? pushJson.data : [];

      tickets.forEach((ticket, idx) => {
        if (ticket?.status === 'ok') {
          sentCount += 1;
        } else {
          failedCount += 1;
          if (ticket?.details?.error === 'DeviceNotRegistered') {
            const deadToken = batch[idx];
            if (deadToken) expiredTokens.push(deadToken);
          }
        }
      });
    }

    const nowIso = new Date().toISOString();

    // 7. Tandai artikel sudah disiarkan agar tidak terduplikasi saat diedit kembali
    if (hasPushNotifiedColumn && sentCount > 0) {
      await adminClient
        .from('health_education')
        .update({ push_notified_at: nowIso })
        .eq('id', articleId)
        .is('push_notified_at', null);
    }

    // 8. Nonaktifkan token kedaluwarsa secara otomatis pada kedua tabel
    if (expiredTokens.length > 0) {
      await Promise.all([
        adminClient
          .from('user_push_tokens')
          .update({
            is_active: false,
            last_error: 'DeviceNotRegistered',
            updated_at: nowIso,
          })
          .in('expo_push_token', expiredTokens),
        adminClient
          .from('user_notification_preferences')
          .update({
            expo_push_token: null,
            updated_at: nowIso,
          })
          .in('expo_push_token', expiredTokens),
      ]);
    }

    return jsonResponse({
      sentCount,
      failedCount,
      recipientUserCount: eligibleRecipientUserIds.size,
      expiredCleaned: expiredTokens.length,
      message:
        sentCount > 0
          ? `Notifikasi artikel dikirim ke ${sentCount} perangkat pengguna.`
          : 'Permintaan notifikasi diproses, namun belum ada perangkat yang berhasil menerima ticket.',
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
