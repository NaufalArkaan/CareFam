import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import type { FamilyMember } from '../types';
import {
  CreateSOSEventParams,
  CreateSOSEventResult,
  CreateSOSSimulationParams,
  CreateSOSSimulationResult,
  EndSOSEventResult,
  FamilySosRecipientStatus,
  ParsedSOSSimulationMeta,
  SOSChannel,
  SOSFamilyResponse,
  SOSQueryOptions,
  SOSQueryResult,
  SOSRequest,
  SOSStatus,
  SOSStatusSummary,
  UpdateSOSStatusParams,
  UserSosSettings,
} from '../types/admin';

const SIMULATION_TAG = '[SIMULASI]';
const TEST_MODE_TAG = '[MODE_PENGUJIAN]';
const CHANNEL_FAMILY_TAG = '[JALUR:KONTAK_KELUARGA]';
const CHANNEL_AMBULANCE_TAG = '[JALUR:CARI_AMBULANS]';
const SIMULATION_PHONE_PLACEHOLDER = 'SIMULASI';
const SOS_SETTINGS_STORAGE_PREFIX = 'carefam_sos_settings_v1_';
const SOS_HIDDEN_HISTORY_PREFIX = 'carefam_sos_hidden_v1_';

export const HOSPITAL_SIMULATION_PHONE_PLACEHOLDER = 'Nomor Simulasi';

export const DEFAULT_USER_SOS_SETTINGS: UserSosSettings = {
  primaryContactMemberId: null,
  recipientMemberIds: [],
  selectedHospitalId: null,
  sosNotificationsConsent: false,
  isTestMode: true,
};

// Penyimpanan sementara di memori sesi HANYA jika tabel public.sos_requests belum dimigrasi.
let sessionSimulationStore: SOSRequest[] = [];

function isMissingTableOrColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    code === '42703' ||
    code === '42883' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('column')
  );
}

function sanitizeScope(userId: string): string {
  const cleaned = userId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.slice(0, 36) || 'default';
}

function getSosSettingsCacheKey(userId: string): string {
  return `${SOS_SETTINGS_STORAGE_PREFIX}${sanitizeScope(userId)}`;
}

function getHiddenHistoryCacheKey(userId: string): string {
  return `${SOS_HIDDEN_HISTORY_PREFIX}${sanitizeScope(userId)}`;
}

async function readLocalHiddenHistoryIds(userId: string): Promise<string[]> {
  if (!userId.trim()) return [];
  const raw = await readStorageAsync(getHiddenHistoryCacheKey(userId));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

async function addLocalHiddenHistoryIds(
  userId: string,
  ids: readonly string[]
): Promise<void> {
  if (!userId.trim() || ids.length === 0) return;
  const existing = await readLocalHiddenHistoryIds(userId);
  const merged = Array.from(new Set([...existing, ...ids]));
  await writeStorageAsync(
    getHiddenHistoryCacheKey(userId),
    JSON.stringify(merged)
  );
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

/**
 * Menyamarkan nomor kontak darurat agar nomor lengkap tidak diekspos secara berlebihan.
 */
export function maskContactNumber(contact?: string | null): string {
  if (!contact) return 'Belum tersedia';
  const trimmed = contact.trim();
  if (trimmed.length === 0) return 'Belum tersedia';

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length <= 4) {
    return '****';
  }
  if (digitsOnly.length <= 7) {
    return `${digitsOnly.slice(0, 2)}***${digitsOnly.slice(-2)}`;
  }

  return `${digitsOnly.slice(0, 4)}-****-${digitsOnly.slice(-4)}`;
}

/**
 * Memvalidasi dan menormalkan nomor telepon anggota keluarga untuk dibuka pada dialer perangkat.
 * HANYA digunakan untuk kontak keluarga valid (TIDAK PERNAH untuk rumah sakit/layanan darurat).
 */
export function sanitizeDialableFamilyPhone(
  rawPhone?: string | null
): string | null {
  if (!rawPhone) return null;
  const trimmed = rawPhone.trim();
  const hasLeadingPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  // Tolak nomor layanan darurat pendek (mis. 112, 118, 119, 911) atau nomor tidak valid
  if (digits.length < 8 || digits.length > 15) {
    return null;
  }
  return hasLeadingPlus ? `+${digits}` : digits;
}

// =============================================================================
// PREFERENSI EMERGENCY SOS & PENERIMA KELUARGA TERVERIFIKASI
// =============================================================================

export async function loadUserSosSettings(
  userId: string
): Promise<UserSosSettings> {
  if (!userId.trim()) {
    return { ...DEFAULT_USER_SOS_SETTINGS };
  }

  let cached: UserSosSettings | null = null;
  const rawCache = await readStorageAsync(getSosSettingsCacheKey(userId));
  if (rawCache) {
    try {
      const parsed = JSON.parse(rawCache) as Partial<UserSosSettings>;
      cached = {
        ...DEFAULT_USER_SOS_SETTINGS,
        ...parsed,
        recipientMemberIds: Array.isArray(parsed.recipientMemberIds)
          ? parsed.recipientMemberIds.filter(
              (id): id is string => typeof id === 'string'
            )
          : [],
      };
    } catch {
      cached = null;
    }
  }

  try {
    const { data, error } = await supabase
      .from('user_notification_preferences')
      .select(
        'sos_primary_contact_member_id, sos_recipient_member_ids, sos_selected_hospital_id, sos_notifications_consent, sos_test_mode'
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (!error && data) {
      const row = data as {
        sos_primary_contact_member_id?: string | null;
        sos_recipient_member_ids?: string[] | null;
        sos_selected_hospital_id?: string | null;
        sos_notifications_consent?: boolean | null;
        sos_test_mode?: boolean | null;
      };
      const resolved: UserSosSettings = {
        primaryContactMemberId: row.sos_primary_contact_member_id ?? null,
        recipientMemberIds: Array.isArray(row.sos_recipient_member_ids)
          ? row.sos_recipient_member_ids
          : [],
        selectedHospitalId: row.sos_selected_hospital_id ?? null,
        sosNotificationsConsent: row.sos_notifications_consent === true,
        isTestMode: row.sos_test_mode !== false,
      };
      await writeStorageAsync(
        getSosSettingsCacheKey(userId),
        JSON.stringify(resolved)
      );
      return resolved;
    }
  } catch {
    // Fallback ke cache lokal bila migration 08 belum dijalankan
  }

  return cached ?? { ...DEFAULT_USER_SOS_SETTINGS };
}

export async function saveUserSosSettings(
  userId: string,
  settings: UserSosSettings
): Promise<UserSosSettings> {
  const sanitized: UserSosSettings = {
    primaryContactMemberId: settings.primaryContactMemberId || null,
    recipientMemberIds: Array.from(
      new Set(settings.recipientMemberIds.filter(Boolean))
    ),
    selectedHospitalId: settings.selectedHospitalId || null,
    sosNotificationsConsent: settings.sosNotificationsConsent === true,
    isTestMode: settings.isTestMode === true,
  };

  await writeStorageAsync(
    getSosSettingsCacheKey(userId),
    JSON.stringify(sanitized)
  );

  if (userId.trim()) {
    try {
      await supabase.from('user_notification_preferences').upsert(
        {
          user_id: userId,
          sos_primary_contact_member_id: sanitized.primaryContactMemberId,
          sos_recipient_member_ids: sanitized.recipientMemberIds,
          sos_selected_hospital_id: sanitized.selectedHospitalId,
          sos_notifications_consent: sanitized.sosNotificationsConsent,
          sos_test_mode: sanitized.isTestMode,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
    } catch {
      // Cache lokal tetap tersimpan jika migration 08 belum diterapkan
    }
  }

  return sanitized;
}

/**
 * Memeriksa status verifikasi akun CareFam, persetujuan (consent), dan token push
 * dari anggota keluarga melalui RPC aman di server (tanpa membocorkan Expo Push Token).
 */
export async function getVerifiedFamilySosRecipientStatuses(
  members: readonly FamilyMember[],
  currentUserId: string
): Promise<Record<string, FamilySosRecipientStatus>> {
  const fallbackMap: Record<string, FamilySosRecipientStatus> = {};
  for (const m of members) {
    const linked = Boolean(m.userId && m.userId !== currentUserId);
    fallbackMap[m.id] = {
      memberId: m.id,
      linkedUserId: m.userId ?? null,
      hasVerifiedAccount: linked,
      hasConsent: false,
      hasPushToken: false,
      isEligibleForPush: false,
    };
  }

  if (members.length === 0 || !currentUserId.trim()) {
    return fallbackMap;
  }

  try {
    const { data, error } = await supabase.rpc(
      'get_family_sos_recipient_status',
      {
        p_member_ids: members.map((m) => m.id),
      }
    );

    if (error || !Array.isArray(data)) {
      return fallbackMap;
    }

    for (const row of data as Array<{
      member_id: string;
      linked_user_id: string | null;
      has_verified_account: boolean;
      has_consent: boolean;
      has_push_token: boolean;
    }>) {
      const eligible =
        row.has_verified_account && row.has_consent && row.has_push_token;
      fallbackMap[row.member_id] = {
        memberId: row.member_id,
        linkedUserId: row.linked_user_id,
        hasVerifiedAccount: row.has_verified_account,
        hasConsent: row.has_consent,
        hasPushToken: row.has_push_token,
        isEligibleForPush: eligible,
      };
    }

    return fallbackMap;
  } catch {
    return fallbackMap;
  }
}

// =============================================================================
// PARSING METADATA & LABEL STATUS (KOMPATIBEL DENGAN ADMIN SOS MONITORING)
// =============================================================================

function buildSimulationNotes(params: CreateSOSSimulationParams): string {
  const channelTag =
    params.channel === 'family_contact'
      ? CHANNEL_FAMILY_TAG
      : CHANNEL_AMBULANCE_TAG;
  const targetDetail = params.targetRelationOrCode
    ? `${params.targetName} (${params.targetRelationOrCode})`
    : params.targetName;
  const actionInfo =
    params.channel === 'family_contact'
      ? `Simulasi pemberitahuan dalam aplikasi ke anggota keluarga: ${targetDetail}. Tidak menghubungi nomor asli.`
      : `Simulasi pemanggilan layanan ambulans demo: ${targetDetail}. Tidak menghubungi layanan darurat sungguhan.`;
  const extraNotes = params.userNotes?.trim()
    ? ` Catatan simulasi: ${params.userNotes.trim()}`
    : '';

  return `${SIMULATION_TAG} ${channelTag} ${actionInfo}${extraNotes}`;
}

export function parseSOSSimulationMeta(
  record: SOSRequest
): ParsedSOSSimulationMeta {
  const rawNotes = record.notes || '';
  const hasSimTag =
    record.is_test_mode === true ||
    rawNotes.includes(SIMULATION_TAG) ||
    rawNotes.includes(TEST_MODE_TAG) ||
    record.phone_number.toUpperCase().includes('SIMULASI');

  let channel: SOSChannel | 'unknown' = 'unknown';
  let channelLabel = record.is_test_mode ? 'Mode Pengujian SOS' : 'Emergency SOS';

  if (rawNotes.includes(CHANNEL_FAMILY_TAG)) {
    channel = 'family_contact';
    channelLabel = 'Kontak Keluarga';
  } else if (rawNotes.includes(CHANNEL_AMBULANCE_TAG)) {
    channel = 'ambulance_demo';
    channelLabel = 'Rumah Sakit (Simulasi)';
  }

  const cleanNotes = rawNotes
    .replace(SIMULATION_TAG, '')
    .replace(TEST_MODE_TAG, '')
    .replace(CHANNEL_FAMILY_TAG, '')
    .replace(CHANNEL_AMBULANCE_TAG, '')
    .trim();

  return {
    isSimulation: hasSimTag,
    channel,
    channelLabel,
    targetLabel: record.primary_contact_name || record.family_member_name,
    cleanNotes:
      cleanNotes || 'Catatan kejadian SOS CareFam tanpa keterangan tambahan.',
  };
}

export function getSOSSimulationStatusLabel(status: SOSStatus): string {
  switch (status) {
    case 'active':
      return 'Aktif';
    case 'responding':
      return 'Direspons';
    case 'resolved':
      return 'Selesai';
    case 'cancelled':
      return 'Dibatalkan';
  }
}

// =============================================================================
// PEMBUATAN KEJADIAN EMERGENCY SOS (TERINTEGRASI KELUARGA + RS SIMULASI + ADMIN)
// =============================================================================

export async function createUserSOSEvent(
  params: CreateSOSEventParams
): Promise<CreateSOSEventResult> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let callerName = 'Pengguna CareFam';
  let userId: string | null = null;

  if (user) {
    userId = user.id;

    // Cegah pembuatan kejadian SOS baru bila masih ada kejadian aktif milik pengguna yang sama
    const hasLocalActive = sessionSimulationStore.some(
      (r) =>
        r.user_id === user.id &&
        (r.status === 'active' || r.status === 'responding')
    );
    if (hasLocalActive) {
      throw new Error(
        'Masih terdapat kejadian SOS aktif milik akun Anda. Akhiri kejadian aktif terlebih dahulu.'
      );
    }

    try {
      const { data: existingActive } = await supabase
        .from('sos_requests')
        .select('id')
        .eq('user_id', user.id)
        .in('status', ['active', 'responding'])
        .limit(1);

      if (existingActive && existingActive.length > 0) {
        throw new Error(
          'Masih terdapat kejadian SOS aktif milik akun Anda. Akhiri kejadian aktif terlebih dahulu.'
        );
      }
    } catch (checkErr: unknown) {
      if (
        checkErr instanceof Error &&
        checkErr.message.includes('kejadian SOS aktif')
      ) {
        throw checkErr;
      }
      // Abaikan bila tabel belum dimigrasi
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name, callsign')
      .eq('id', user.id)
      .maybeSingle();

    const metaName =
      typeof user.user_metadata?.full_name === 'string'
        ? user.user_metadata.full_name
        : typeof user.user_metadata?.callsign === 'string'
          ? user.user_metadata.callsign
          : null;

    callerName =
      profile?.full_name ||
      profile?.callsign ||
      metaName ||
      (user.email ? user.email.split('@')[0] : 'Pengguna CareFam');
  }

  const contactLabel = params.primaryContactName
    ? params.primaryContactRelation
      ? `${params.primaryContactName} (${params.primaryContactRelation})`
      : params.primaryContactName
    : 'Belum dipilih';

  const hospitalSimLabel = params.selectedHospitalName
    ? `${params.selectedHospitalName} (SIMULASI)`
    : null;

  const validLatitude =
    params.locationUsed && typeof params.latitude === 'number'
      ? params.latitude
      : null;
  const validLongitude =
    params.locationUsed && typeof params.longitude === 'number'
      ? params.longitude
      : null;
  const hasValidCoords = validLatitude !== null && validLongitude !== null;

  const locationSummary = hasValidCoords
    ? `${params.isTestMode ? '[MODE PENGUJIAN] ' : ''}Koordinat perangkat${
        typeof params.locationAccuracy === 'number'
          ? ` (Akurasi ±${Math.round(params.locationAccuracy)} m)`
          : ''
      }`
    : 'Lokasi perangkat tidak dilampirkan';

  const modePrefix = params.isTestMode
    ? `${SIMULATION_TAG} ${TEST_MODE_TAG}`
    : `${SIMULATION_TAG}`;
  const hospitalNote = hospitalSimLabel
    ? ` Tujuan faskes: ${hospitalSimLabel} (tidak menghubungi RS sungguhan).`
    : '';
  const extraUserNotes = params.userNotes?.trim()
    ? ` Catatan: ${params.userNotes.trim()}`
    : '';

  const structuredNotes = `${modePrefix} ${CHANNEL_FAMILY_TAG} Kontak utama: ${contactLabel}.${hospitalNote}${extraUserNotes}`;

  const basePayload = {
    user_id: userId,
    caller_name: callerName,
    phone_number: SIMULATION_PHONE_PLACEHOLDER,
    family_member_name: contactLabel,
    emergency_type: params.emergencyType,
    notes: structuredNotes,
    latitude: validLatitude,
    longitude: validLongitude,
    location_address: locationSummary,
    status: 'active' as SOSStatus,
    responder_notes: null,
    dispatched_facility: hospitalSimLabel,
  };

  const extendedPayload = {
    ...basePayload,
    is_test_mode: params.isTestMode,
    selected_hospital_id: params.selectedHospitalId,
    selected_hospital_name: hospitalSimLabel,
    primary_contact_name: contactLabel,
    notified_family_count: 0,
    notified_user_ids: [] as string[],
    family_responses: [] as SOSFamilyResponse[],
  };

  let savedRecord: SOSRequest | null = null;
  let savedToSupabase = false;
  let storageMessage = '';

  try {
    let insertRes = await supabase
      .from('sos_requests')
      .insert([extendedPayload])
      .select('*')
      .single();

    if (insertRes.error && isMissingTableOrColumnError(insertRes.error)) {
      insertRes = await supabase
        .from('sos_requests')
        .insert([basePayload])
        .select('*')
        .single();
    }

    if (insertRes.error) {
      if (isMissingTableOrColumnError(insertRes.error)) {
        savedRecord = createLocalSimulationRecord({
          ...extendedPayload,
        });
        sessionSimulationStore = [savedRecord, ...sessionSimulationStore];
        savedToSupabase = false;
        storageMessage =
          'Kejadian dicatat pada sesi aplikasi (tabel/kolom sos_requests belum dimigrasi di Supabase).';
      } else {
        throw new Error(
          insertRes.error.message || 'Gagal menyimpan kejadian SOS ke Supabase.'
        );
      }
    } else {
      savedRecord = {
        ...(insertRes.data as SOSRequest),
        is_test_mode: params.isTestMode,
        selected_hospital_id: params.selectedHospitalId,
        selected_hospital_name: hospitalSimLabel,
        primary_contact_name: contactLabel,
      };
      savedToSupabase = true;
      storageMessage = params.isTestMode
        ? 'Mode Pengujian SOS tercatat di Supabase (Admin SOS Monitoring). Tidak ada panggilan atau push nyata yang dikirim.'
        : 'Kejadian SOS berhasil dicatat di Supabase dan terpantau pada Admin SOS Monitoring.';
      sessionSimulationStore = [
        savedRecord,
        ...sessionSimulationStore.filter((item) => item.id !== savedRecord?.id),
      ];
    }
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      err.message.toLowerCase().includes('does not exist')
    ) {
      savedRecord = createLocalSimulationRecord(extendedPayload);
      sessionSimulationStore = [savedRecord, ...sessionSimulationStore];
      savedToSupabase = false;
      storageMessage =
        'Kejadian dicatat pada sesi aplikasi (tabel sos_requests belum tersedia di Supabase).';
    } else {
      throw err;
    }
  }

  // Kirim push ke anggota keluarga terverifikasi via backend Edge Function HANYA jika BUKAN Mode Pengujian
  let pushDispatchedCount = 0;
  let pushStatusMessage =
    'Mode Pengujian aktif: tidak ada notifikasi push darurat nyata yang dikirim ke keluarga.';

  if (!params.isTestMode) {
    if (!savedToSupabase || !savedRecord) {
      pushStatusMessage =
        'Notifikasi push keluarga dilewati karena kejadian SOS belum tersimpan di server Supabase.';
    } else if (params.recipientMemberIds.length === 0) {
      pushStatusMessage =
        'Tidak ada penerima keluarga yang dipilih untuk notifikasi push.';
    } else {
      try {
        const { data: fnData, error: fnError } =
          await supabase.functions.invoke('send-sos-family-push', {
            body: {
              sosRequestId: savedRecord.id,
              recipientMemberIds: params.recipientMemberIds,
            },
          });

        if (fnError) {
          pushStatusMessage =
            'Backend Edge Function `send-sos-family-push` belum aktif atau belum dapat dijangkau. Kejadian SOS tetap tercatat di database.';
        } else {
          const parsed = (fnData ?? {}) as {
            sentCount?: number;
            message?: string;
            error?: string;
          };
          pushDispatchedCount =
            typeof parsed.sentCount === 'number' ? parsed.sentCount : 0;
          pushStatusMessage =
            parsed.message ||
            parsed.error ||
            `Notifikasi push diproses untuk ${pushDispatchedCount} akun keluarga terverifikasi.`;
          savedRecord = {
            ...savedRecord,
            notified_family_count: pushDispatchedCount,
          };
        }
      } catch {
        pushStatusMessage =
          'Edge Function `send-sos-family-push` belum tersedia. Kejadian SOS tetap tersimpan aman di Supabase.';
      }
    }
  }

  return {
    record: savedRecord as SOSRequest,
    savedToSupabase,
    storageMessage,
    pushDispatchedCount,
    pushStatusMessage,
  };
}

/**
 * Mengakhiri kejadian SOS aktif milik pengguna (status 'resolved' atau 'cancelled'),
 * menyimpan timestamp penyelesaian (resolved_at), menyinkronkan ke Admin SOS Monitoring,
 * serta mengirim kabar penghentian SOS ke anggota keluarga apabila sebelumnya
 * peringatan sungguhan benar-benar dikirim (TANPA mengklaim aman secara medis).
 */
export async function endOwnSOSEvent(
  record: SOSRequest,
  nextStatus: 'resolved' | 'cancelled'
): Promise<EndSOSEventResult> {
  if (record.status !== 'active' && record.status !== 'responding') {
    throw new Error('Kejadian SOS ini sudah berakhir.');
  }

  const updated = await updateOwnSOSStatus(record.id, nextStatus);

  const hadRealFamilyAlert =
    record.is_test_mode !== true &&
    !record.id.startsWith('sim-') &&
    ((record.notified_family_count ?? 0) > 0 ||
      (Array.isArray(record.notified_user_ids) &&
        record.notified_user_ids.length > 0));

  if (!hadRealFamilyAlert) {
    return {
      record: updated,
      notifiedFamilyCount: 0,
      familyNoticeMessage: record.is_test_mode
        ? 'Mode Pengujian: status SOS diperbarui tanpa mengirim push ke keluarga.'
        : 'Status SOS diperbarui di Supabase dan tersinkron ke dashboard admin.',
    };
  }

  try {
    const { data: fnData, error: fnError } = await supabase.functions.invoke(
      'send-sos-family-push',
      {
        body: {
          action: 'ended',
          sosRequestId: record.id,
          endedStatus: nextStatus,
        },
      }
    );

    if (fnError) {
      return {
        record: updated,
        notifiedFamilyCount: 0,
        familyNoticeMessage:
          'Status SOS telah diakhiri, namun pemberitahuan push lanjutan ke keluarga belum dapat dikirim.',
      };
    }

    const parsed = (fnData ?? {}) as { sentCount?: number; message?: string };
    const sentCount =
      typeof parsed.sentCount === 'number' ? parsed.sentCount : 0;

    return {
      record: updated,
      notifiedFamilyCount: sentCount,
      familyNoticeMessage:
        parsed.message ||
        `Informasi penghentian SOS dikirim ke ${sentCount} anggota keluarga.`,
    };
  } catch {
    return {
      record: updated,
      notifiedFamilyCount: 0,
      familyNoticeMessage:
        'Status SOS telah diakhiri di Supabase. Layanan push lanjutan keluarga belum terjangkau.',
    };
  }
}

/**
 * Soft-delete / menyembunyikan riwayat SOS milik pengguna sendiri (individual atau multi-pilih).
 * - HANYA mengizinkan status 'resolved' atau 'cancelled' milik akun aktif.
 * - TIDAK PERNAH menyembunyikan kejadian yang masih 'active' / 'responding'.
 * - TIDAK menghapus baris fisik agar catatan Admin SOS Monitoring tetap tersedia.
 */
export async function hideOwnSOSHistory(
  recordsToHide: readonly SOSRequest[]
): Promise<{ hiddenCount: number }> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Autentikasi diperlukan untuk mengelola riwayat SOS.');
  }

  const eligible = recordsToHide.filter(
    (item) =>
      item.user_id === user.id &&
      (item.status === 'resolved' || item.status === 'cancelled')
  );

  if (eligible.length === 0) {
    throw new Error(
      'Hanya riwayat milik Anda yang sudah selesai atau dibatalkan yang dapat dihapus.'
    );
  }

  const eligibleIds = eligible.map((item) => item.id);
  const nowIso = new Date().toISOString();

  // Tandai pada local store & cache pengguna (fallback bila migration 09 belum dijalankan)
  sessionSimulationStore = sessionSimulationStore.map((item) =>
    eligibleIds.includes(item.id)
      ? { ...item, hidden_by_user_at: nowIso }
      : item
  );
  await addLocalHiddenHistoryIds(user.id, eligibleIds);

  const dbIds = eligibleIds.filter((id) => !id.startsWith('sim-'));
  if (dbIds.length > 0) {
    try {
      const { error } = await supabase.rpc('hide_own_sos_history', {
        p_sos_ids: dbIds,
      });
      if (error && !isMissingTableOrColumnError(error)) {
        throw new Error(error.message || 'Gagal menyembunyikan riwayat SOS.');
      }
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        !err.message.toLowerCase().includes('does not exist') &&
        !err.message.toLowerCase().includes('function')
      ) {
        throw err;
      }
    }
  }

  return { hiddenCount: eligible.length };
}

/**
 * Membersihkan (soft-delete) seluruh riwayat SOS milik pengguna yang sudah selesai/dibatalkan.
 * Catatan aktif tetap dipertahankan dan catatan Admin SOS Monitoring tetap utuh.
 */
export async function clearOwnCompletedSOSHistory(
  currentRecords: readonly SOSRequest[]
): Promise<{ hiddenCount: number }> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Autentikasi diperlukan untuk membersihkan riwayat SOS.');
  }

  const completedOwned = currentRecords.filter(
    (item) =>
      item.user_id === user.id &&
      (item.status === 'resolved' || item.status === 'cancelled')
  );

  if (completedOwned.length === 0) {
    return { hiddenCount: 0 };
  }

  const ids = completedOwned.map((item) => item.id);
  const nowIso = new Date().toISOString();

  sessionSimulationStore = sessionSimulationStore.map((item) =>
    ids.includes(item.id) ? { ...item, hidden_by_user_at: nowIso } : item
  );
  await addLocalHiddenHistoryIds(user.id, ids);

  try {
    const { error } = await supabase.rpc('clear_own_completed_sos_history');
    if (error && !isMissingTableOrColumnError(error)) {
      throw new Error(error.message || 'Gagal membersihkan riwayat selesai.');
    }
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      !err.message.toLowerCase().includes('does not exist') &&
      !err.message.toLowerCase().includes('function')
    ) {
      throw err;
    }
  }

  return { hiddenCount: completedOwned.length };
}

/**
 * Mengubah status kejadian SOS milik pengguna sendiri menjadi 'resolved' atau 'cancelled'
 * menggunakan RPC aman (tidak membuka akses update bebas ke kolom admin).
 */
export async function updateOwnSOSStatus(
  sosId: string,
  status: 'resolved' | 'cancelled'
): Promise<SOSRequest | null> {
  const now = new Date().toISOString();

  if (sosId.startsWith('sim-')) {
    sessionSimulationStore = sessionSimulationStore.map((r) =>
      r.id === sosId
        ? {
            ...r,
            status,
            resolved_at: now,
            updated_at: now,
          }
        : r
    );
    return sessionSimulationStore.find((r) => r.id === sosId) ?? null;
  }

  try {
    const { data, error } = await supabase.rpc('update_own_sos_status', {
      p_sos_id: sosId,
      p_status: status,
    });

    if (error) {
      if (isMissingTableOrColumnError(error)) {
        return null;
      }
      throw new Error(error.message || 'Gagal memperbarui status SOS.');
    }

    const updated = data as SOSRequest;
    sessionSimulationStore = sessionSimulationStore.map((r) =>
      r.id === sosId ? updated : r
    );
    return updated;
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      err.message.toLowerCase().includes('does not exist')
    ) {
      return null;
    }
    throw err;
  }
}

/**
 * Mencatat respons keluarga terverifikasi terhadap kejadian SOS.
 */
export async function acknowledgeFamilySOS(
  sosId: string,
  responseNote = 'Sedang menghubungi dan mengecek kondisi keluarga'
): Promise<SOSRequest | null> {
  if (sosId.startsWith('sim-')) {
    const now = new Date().toISOString();
    const entry: SOSFamilyResponse = {
      user_id: 'local',
      responder_name: 'Anggota Keluarga',
      note: responseNote,
      responded_at: now,
    };
    sessionSimulationStore = sessionSimulationStore.map((r) =>
      r.id === sosId
        ? {
            ...r,
            status: r.status === 'active' ? 'responding' : r.status,
            family_responses: [...(r.family_responses ?? []), entry],
            updated_at: now,
          }
        : r
    );
    return sessionSimulationStore.find((r) => r.id === sosId) ?? null;
  }

  const { data, error } = await supabase.rpc('acknowledge_family_sos', {
    p_sos_id: sosId,
    p_response_note: responseNote,
  });

  if (error) {
    throw new Error(error.message || 'Gagal mencatat respons keluarga.');
  }

  return (data as SOSRequest) ?? null;
}

/**
 * Wrapper kompatibilitas lama untuk simulasi modul sebelumnya.
 */
export async function createUserSOSSimulation(
  params: CreateSOSSimulationParams
): Promise<CreateSOSSimulationResult> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let callerName = 'Pengguna CareFam (Simulasi)';
  let userId: string | null = null;

  if (user) {
    userId = user.id;

    // Cegah pembuatan kejadian SOS baru bila masih ada kejadian aktif milik pengguna yang sama
    const hasLocalActive = sessionSimulationStore.some(
      (r) =>
        r.user_id === user.id &&
        (r.status === 'active' || r.status === 'responding')
    );
    if (hasLocalActive) {
      throw new Error(
        'Masih terdapat kejadian SOS aktif milik akun Anda. Akhiri kejadian aktif terlebih dahulu.'
      );
    }

    try {
      const { data: existingActive } = await supabase
        .from('sos_requests')
        .select('id')
        .eq('user_id', user.id)
        .in('status', ['active', 'responding'])
        .limit(1);

      if (existingActive && existingActive.length > 0) {
        throw new Error(
          'Masih terdapat kejadian SOS aktif milik akun Anda. Akhiri kejadian aktif terlebih dahulu.'
        );
      }
    } catch (checkErr: unknown) {
      if (
        checkErr instanceof Error &&
        checkErr.message.includes('kejadian SOS aktif')
      ) {
        throw checkErr;
      }
      // Abaikan bila tabel belum dimigrasi
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name, callsign')
      .eq('id', user.id)
      .maybeSingle();

    const metaName =
      typeof user.user_metadata?.full_name === 'string'
        ? user.user_metadata.full_name
        : typeof user.user_metadata?.callsign === 'string'
          ? user.user_metadata.callsign
          : null;

    callerName =
      profile?.full_name ||
      profile?.callsign ||
      metaName ||
      (user.email ? user.email.split('@')[0] : 'Pengguna CareFam');
  }

  const targetFormatted = params.targetRelationOrCode
    ? `${params.targetName} (${params.targetRelationOrCode})`
    : params.targetName;

  const validLatitude =
    params.locationUsed && typeof params.latitude === 'number'
      ? params.latitude
      : null;
  const validLongitude =
    params.locationUsed && typeof params.longitude === 'number'
      ? params.longitude
      : null;
  const hasValidCoords = validLatitude !== null && validLongitude !== null;

  const locationSummary = hasValidCoords
    ? `[SIMULASI] Koordinat perangkat untuk demo${
        typeof params.locationAccuracy === 'number'
          ? ` (Akurasi ±${Math.round(params.locationAccuracy)} m)`
          : ''
      }`
    : '[SIMULASI] Alternatif simulasi tanpa lokasi perangkat';

  const payload = {
    user_id: userId,
    caller_name: callerName,
    phone_number: SIMULATION_PHONE_PLACEHOLDER,
    family_member_name:
      params.channel === 'ambulance_demo'
        ? `${params.targetName} [SIMULASI]`
        : targetFormatted,
    emergency_type: params.emergencyType,
    notes: buildSimulationNotes(params),
    latitude: hasValidCoords ? validLatitude : null,
    longitude: hasValidCoords ? validLongitude : null,
    location_address: locationSummary,
    status: 'active' as SOSStatus,
    responder_notes: null,
    dispatched_facility:
      params.channel === 'ambulance_demo'
        ? `${params.targetName} (SIMULASI)`
        : null,
  };

  try {
    const { data, error } = await supabase
      .from('sos_requests')
      .insert([payload])
      .select('*')
      .single();

    if (error) {
      if (isMissingTableOrColumnError(error)) {
        const localRecord = createLocalSimulationRecord(payload);
        sessionSimulationStore = [localRecord, ...sessionSimulationStore];
        return {
          record: localRecord,
          savedToSupabase: false,
          storageMessage:
            'Simulasi selesai dicatat pada sesi aplikasi (tabel public.sos_requests belum dimigrasi di Supabase).',
        };
      }
      throw new Error(
        error.message || 'Gagal mencatat permintaan simulasi ke Supabase.'
      );
    }

    const saved = data as SOSRequest;
    sessionSimulationStore = [
      saved,
      ...sessionSimulationStore.filter((item) => item.id !== saved.id),
    ];

    return {
      record: saved,
      savedToSupabase: true,
      storageMessage:
        'Permintaan simulasi berhasil dicatat di Supabase dan dapat dipantau pada Admin SOS Monitoring.',
    };
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      err.message.toLowerCase().includes('does not exist')
    ) {
      const localRecord = createLocalSimulationRecord(payload);
      sessionSimulationStore = [localRecord, ...sessionSimulationStore];
      return {
        record: localRecord,
        savedToSupabase: false,
        storageMessage:
          'Simulasi selesai dicatat pada sesi aplikasi (tabel public.sos_requests belum tersedia di Supabase).',
      };
    }
    throw err;
  }
}

function createLocalSimulationRecord(payload: {
  user_id: string | null;
  caller_name: string;
  phone_number: string;
  family_member_name: string | null;
  emergency_type: SOSRequest['emergency_type'];
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  location_address: string | null;
  status: SOSStatus;
  responder_notes: string | null;
  dispatched_facility: string | null;
  is_test_mode?: boolean;
  selected_hospital_id?: string | null;
  selected_hospital_name?: string | null;
  primary_contact_name?: string | null;
  notified_family_count?: number;
  notified_user_ids?: string[];
  family_responses?: SOSFamilyResponse[];
}): SOSRequest {
  const now = new Date().toISOString();
  return {
    id: `sim-${Date.now()}`,
    ...payload,
    resolved_at: null,
    created_at: now,
    updated_at: now,
  };
}

/**
 * Mengambil riwayat kejadian SOS milik User yang sedang login
 * (serta kejadian keluarga yang menyertakan akun ini pada notified_user_ids sesuai RLS).
 */
export async function getUserSOSSimulations(): Promise<{
  records: SOSRequest[];
  isSupabaseTableMissing: boolean;
}> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { records: [], isSupabaseTableMissing: false };
  }

  const { data, error } = await supabase
    .from('sos_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20);

  const hiddenIds = new Set(await readLocalHiddenHistoryIds(user.id));

  const isVisibleToUser = (item: SOSRequest): boolean => {
    const isActive = item.status === 'active' || item.status === 'responding';
    // Kejadian aktif tidak pernah disembunyikan
    if (isActive) return true;
    if (item.user_id === user.id) {
      if (item.hidden_by_user_at) return false;
      if (hiddenIds.has(item.id)) return false;
    }
    return true;
  };

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      const userLocal = sessionSimulationStore.filter(
        (item) =>
          (item.user_id === user.id || item.user_id === null) &&
          isVisibleToUser(item)
      );
      return { records: userLocal, isSupabaseTableMissing: true };
    }
    throw new Error(error.message || 'Gagal memuat riwayat Emergency SOS.');
  }

  // Filter hanya milik sendiri atau yang menargetkan akun ini (dan belum di-soft-delete pemiliknya)
  const scoped = ((data as SOSRequest[]) || []).filter(
    (item) =>
      (item.user_id === user.id ||
        (Array.isArray(item.notified_user_ids) &&
          item.notified_user_ids.includes(user.id))) &&
      isVisibleToUser(item)
  );

  return {
    records: scoped,
    isSupabaseTableMissing: false,
  };
}

/**
 * Mengambil daftar permintaan SOS dari tabel public.sos_requests untuk Admin SOS Monitoring.
 */
export async function getAdminSOSRequests(
  options: SOSQueryOptions = {}
): Promise<SOSQueryResult> {
  const {
    search = '',
    typeFilter = 'all',
    statusFilter = 'all',
    channelFilter = 'all',
    page = 1,
    pageSize = 10,
  } = options;

  let query = supabase.from('sos_requests').select('*', { count: 'exact' });

  const cleanSearch = search.trim();
  if (cleanSearch) {
    query = query.or(
      `caller_name.ilike.%${cleanSearch}%,family_member_name.ilike.%${cleanSearch}%,location_address.ilike.%${cleanSearch}%,notes.ilike.%${cleanSearch}%,dispatched_facility.ilike.%${cleanSearch}%`
    );
  }

  if (typeFilter && typeFilter !== 'all') {
    query = query.eq('emergency_type', typeFilter);
  }

  if (statusFilter && statusFilter !== 'all') {
    query = query.eq('status', statusFilter);
  }

  if (channelFilter === 'family_contact') {
    query = query.ilike('notes', `%${CHANNEL_FAMILY_TAG}%`);
  } else if (channelFilter === 'ambulance_demo') {
    query = query.ilike('notes', `%${CHANNEL_AMBULANCE_TAG}%`);
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  query = query.order('created_at', { ascending: false }).range(from, to);

  const { data, count, error } = await query;

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      return filterSessionSimulations(
        cleanSearch,
        typeFilter,
        statusFilter,
        channelFilter,
        page,
        pageSize
      );
    }
    throw new Error(
      error.message || 'Gagal memuat data SOS Monitoring dari Supabase.'
    );
  }

  const summary = await getSOSStatusSummary();
  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return {
    requests: (data as SOSRequest[]) || [],
    totalCount,
    page,
    pageSize,
    totalPages,
    summary,
    isSupabaseTableMissing: false,
  };
}

export async function getSOSRequestById(
  id: string
): Promise<SOSRequest | null> {
  const { data, error } = await supabase
    .from('sos_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      return sessionSimulationStore.find((r) => r.id === id) || null;
    }
    throw new Error(error.message || 'Gagal memuat detail kejadian SOS.');
  }

  return (data as SOSRequest) || null;
}

export async function updateSOSStatus(
  id: string,
  params: UpdateSOSStatusParams
): Promise<SOSRequest> {
  const now = new Date().toISOString();
  const updatePayload = {
    status: params.status,
    responder_notes:
      params.responder_notes !== undefined ? params.responder_notes : null,
    dispatched_facility:
      params.dispatched_facility !== undefined
        ? params.dispatched_facility
        : null,
    resolved_at: params.status === 'resolved' ? now : null,
    updated_at: now,
  };

  const { data, error } = await supabase
    .from('sos_requests')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .single();

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      sessionSimulationStore = sessionSimulationStore.map((r) =>
        r.id === id ? { ...r, ...updatePayload } : r
      );
      const updated = sessionSimulationStore.find((r) => r.id === id);
      if (!updated) {
        throw new Error('Data SOS tidak ditemukan pada sesi lokal.');
      }
      return updated;
    }
    throw new Error(error.message || 'Gagal memperbarui status SOS.');
  }

  const updatedRecord = data as SOSRequest;
  sessionSimulationStore = sessionSimulationStore.map((r) =>
    r.id === id ? updatedRecord : r
  );

  return updatedRecord;
}

export async function getTotalSOSCount(): Promise<number> {
  const { count, error } = await supabase
    .from('sos_requests')
    .select('*', { count: 'exact', head: true });

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      return sessionSimulationStore.length;
    }
    return 0;
  }

  return count ?? 0;
}

async function getSOSStatusSummary(): Promise<SOSStatusSummary> {
  const { data, error } = await supabase.from('sos_requests').select('status');
  if (error || !data) {
    return computeSessionSummary();
  }

  let active = 0;
  let responding = 0;
  let resolved = 0;
  let cancelled = 0;

  for (const row of data as Array<{ status: string }>) {
    if (row.status === 'active') active++;
    else if (row.status === 'responding') responding++;
    else if (row.status === 'resolved') resolved++;
    else if (row.status === 'cancelled') cancelled++;
  }

  return {
    total: data.length,
    active,
    responding,
    resolved,
    cancelled,
  };
}

function computeSessionSummary(): SOSStatusSummary {
  let active = 0;
  let responding = 0;
  let resolved = 0;
  let cancelled = 0;

  for (const row of sessionSimulationStore) {
    if (row.status === 'active') active++;
    else if (row.status === 'responding') responding++;
    else if (row.status === 'resolved') resolved++;
    else if (row.status === 'cancelled') cancelled++;
  }

  return {
    total: sessionSimulationStore.length,
    active,
    responding,
    resolved,
    cancelled,
  };
}

function filterSessionSimulations(
  search: string,
  typeFilter: string,
  statusFilter: string,
  channelFilter: 'all' | SOSChannel,
  page: number,
  pageSize: number
): SOSQueryResult {
  let filtered = [...sessionSimulationStore];

  if (search) {
    const lower = search.toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.caller_name.toLowerCase().includes(lower) ||
        (r.family_member_name &&
          r.family_member_name.toLowerCase().includes(lower)) ||
        (r.location_address &&
          r.location_address.toLowerCase().includes(lower)) ||
        (r.notes && r.notes.toLowerCase().includes(lower)) ||
        (r.dispatched_facility &&
          r.dispatched_facility.toLowerCase().includes(lower))
    );
  }

  if (typeFilter && typeFilter !== 'all') {
    filtered = filtered.filter((r) => r.emergency_type === typeFilter);
  }

  if (statusFilter && statusFilter !== 'all') {
    filtered = filtered.filter((r) => r.status === statusFilter);
  }

  if (channelFilter !== 'all') {
    filtered = filtered.filter(
      (r) => parseSOSSimulationMeta(r).channel === channelFilter
    );
  }

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const offset = (page - 1) * pageSize;
  const paginated = filtered.slice(offset, offset + pageSize);

  return {
    requests: paginated,
    totalCount,
    page,
    pageSize,
    totalPages,
    summary: computeSessionSummary(),
    isSupabaseTableMissing: true,
  };
}
