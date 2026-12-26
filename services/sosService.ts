import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import type { FamilyMember } from '../types';
import {
  CheckSOSReceiptsResult,
  CreateSOSEventParams,
  CreateSOSEventResult,
  CreateSOSSimulationParams,
  CreateSOSSimulationResult,
  EndSOSEventResult,
  FamilyPushReadinessStatus,
  FamilySosRecipientStatus,
  ParsedSOSSimulationMeta,
  SOSChannel,
  SOSFamilyResponse,
  SOSMode,
  SOSNotificationLogEntry,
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
  sosMode: 'family_test',
  isTestMode: true,
};

export function getSosModeLabel(mode: SOSMode): string {
  switch (mode) {
    case 'simulation':
      return 'Simulasi SOS';
    case 'family_test':
      return 'Uji Notifikasi Keluarga';
    case 'active':
      return 'SOS Aktif';
  }
}

export function getFamilyReadinessLabel(
  status: FamilyPushReadinessStatus
): string {
  switch (status) {
    case 'ready':
      return 'Notifikasi siap';
    case 'device_unregistered':
      return 'Perangkat belum terdaftar';
    case 'permission_missing':
      return 'Izin notifikasi belum diberikan';
    case 'no_account':
      return 'Profil tanpa akun';
  }
}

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
      const resolvedMode: SOSMode =
        parsed.sosMode === 'simulation' ||
        parsed.sosMode === 'family_test' ||
        parsed.sosMode === 'active'
          ? parsed.sosMode
          : parsed.isTestMode === false
            ? 'active'
            : 'family_test';
      cached = {
        ...DEFAULT_USER_SOS_SETTINGS,
        ...parsed,
        sosMode: resolvedMode,
        isTestMode: resolvedMode !== 'active',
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
    let queryRes = await supabase
      .from('user_notification_preferences')
      .select(
        'sos_primary_contact_member_id, sos_recipient_member_ids, sos_selected_hospital_id, sos_notifications_consent, sos_test_mode, sos_mode'
      )
      .eq('user_id', userId)
      .maybeSingle();

    let rowData: Record<string, unknown> | null =
      (queryRes.data as Record<string, unknown> | null) ?? null;

    if (queryRes.error && isMissingTableOrColumnError(queryRes.error)) {
      const fallbackRes = await supabase
        .from('user_notification_preferences')
        .select(
          'sos_primary_contact_member_id, sos_recipient_member_ids, sos_selected_hospital_id, sos_notifications_consent, sos_test_mode'
        )
        .eq('user_id', userId)
        .maybeSingle();
      if (!fallbackRes.error && fallbackRes.data) {
        rowData = fallbackRes.data as Record<string, unknown>;
      } else {
        rowData = null;
      }
    }

    if (rowData) {
      const rawMode = rowData.sos_mode;
      const resolvedMode: SOSMode =
        rawMode === 'simulation' ||
        rawMode === 'family_test' ||
        rawMode === 'active'
          ? rawMode
          : rowData.sos_test_mode === false
            ? 'active'
            : cached?.sosMode ?? 'family_test';

      const resolved: UserSosSettings = {
        primaryContactMemberId:
          typeof rowData.sos_primary_contact_member_id === 'string'
            ? rowData.sos_primary_contact_member_id
            : null,
        recipientMemberIds: Array.isArray(rowData.sos_recipient_member_ids)
          ? (rowData.sos_recipient_member_ids as string[])
          : [],
        selectedHospitalId:
          typeof rowData.sos_selected_hospital_id === 'string'
            ? rowData.sos_selected_hospital_id
            : null,
        sosNotificationsConsent: rowData.sos_notifications_consent === true,
        sosMode: resolvedMode,
        isTestMode: resolvedMode !== 'active',
      };
      await writeStorageAsync(
        getSosSettingsCacheKey(userId),
        JSON.stringify(resolved)
      );
      return resolved;
    }
  } catch {
    // Fallback ke cache lokal bila migration belum dijalankan
  }

  return cached ?? { ...DEFAULT_USER_SOS_SETTINGS };
}

export async function saveUserSosSettings(
  userId: string,
  settings: UserSosSettings
): Promise<UserSosSettings> {
  const resolvedMode: SOSMode =
    settings.sosMode === 'simulation' ||
    settings.sosMode === 'family_test' ||
    settings.sosMode === 'active'
      ? settings.sosMode
      : settings.isTestMode
        ? 'family_test'
        : 'active';

  const sanitized: UserSosSettings = {
    primaryContactMemberId: settings.primaryContactMemberId || null,
    recipientMemberIds: Array.from(
      new Set(settings.recipientMemberIds.filter(Boolean))
    ),
    selectedHospitalId: settings.selectedHospitalId || null,
    sosNotificationsConsent: settings.sosNotificationsConsent === true,
    sosMode: resolvedMode,
    isTestMode: resolvedMode !== 'active',
  };

  await writeStorageAsync(
    getSosSettingsCacheKey(userId),
    JSON.stringify(sanitized)
  );

  if (userId.trim()) {
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('user_notification_preferences')
        .upsert(
          {
            user_id: userId,
            sos_primary_contact_member_id: sanitized.primaryContactMemberId,
            sos_recipient_member_ids: sanitized.recipientMemberIds,
            sos_selected_hospital_id: sanitized.selectedHospitalId,
            sos_notifications_consent: sanitized.sosNotificationsConsent,
            sos_test_mode: sanitized.isTestMode,
            sos_mode: sanitized.sosMode,
            updated_at: nowIso,
          },
          { onConflict: 'user_id' }
        );

      if (error && isMissingTableOrColumnError(error)) {
        await supabase.from('user_notification_preferences').upsert(
          {
            user_id: userId,
            sos_primary_contact_member_id: sanitized.primaryContactMemberId,
            sos_recipient_member_ids: sanitized.recipientMemberIds,
            sos_selected_hospital_id: sanitized.selectedHospitalId,
            sos_notifications_consent: sanitized.sosNotificationsConsent,
            sos_test_mode: sanitized.isTestMode,
            updated_at: nowIso,
          },
          { onConflict: 'user_id' }
        );
      }
    } catch {
      // Cache lokal tetap tersimpan jika migration belum diterapkan
    }
  }

  return sanitized;
}

function computeReadinessStatus(params: {
  hasVerifiedAccount: boolean;
  hasConsent: boolean;
  hasPushToken: boolean;
}): FamilyPushReadinessStatus {
  if (!params.hasVerifiedAccount) return 'no_account';
  if (!params.hasConsent) return 'permission_missing';
  if (!params.hasPushToken) return 'device_unregistered';
  return 'ready';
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
      activeDeviceCount: 0,
      readinessStatus: linked ? 'permission_missing' : 'no_account',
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
      active_device_count?: number;
    }>) {
      const eligible =
        row.has_verified_account && row.has_consent && row.has_push_token;
      const activeDevices =
        typeof row.active_device_count === 'number'
          ? row.active_device_count
          : row.has_push_token
            ? 1
            : 0;
      fallbackMap[row.member_id] = {
        memberId: row.member_id,
        linkedUserId: row.linked_user_id,
        hasVerifiedAccount: row.has_verified_account,
        hasConsent: row.has_consent,
        hasPushToken: row.has_push_token,
        activeDeviceCount: activeDevices,
        readinessStatus: computeReadinessStatus({
          hasVerifiedAccount: row.has_verified_account,
          hasConsent: row.has_consent,
          hasPushToken: row.has_push_token,
        }),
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

  const effectiveMode: SOSMode = params.sosMode;
  const isNonLiveMode = effectiveMode !== 'active';

  const locationSummary = hasValidCoords
    ? `${
        effectiveMode === 'simulation'
          ? '[SIMULASI] '
          : effectiveMode === 'family_test'
            ? '[UJI NOTIFIKASI] '
            : ''
      }Koordinat perangkat${
        typeof params.locationAccuracy === 'number'
          ? ` (Akurasi ±${Math.round(params.locationAccuracy)} m)`
          : ''
      }`
    : 'Lokasi perangkat tidak dilampirkan';

  const modePrefix =
    effectiveMode === 'simulation'
      ? `${SIMULATION_TAG} ${TEST_MODE_TAG}`
      : effectiveMode === 'family_test'
        ? `${SIMULATION_TAG}`
        : '';
  const hospitalNote = hospitalSimLabel
    ? ` Tujuan faskes: ${hospitalSimLabel} (tidak menghubungi RS sungguhan).`
    : '';
  const extraUserNotes = params.userNotes?.trim()
    ? ` Catatan: ${params.userNotes.trim()}`
    : '';

  const structuredNotes = `${modePrefix ? `${modePrefix} ` : ''}${CHANNEL_FAMILY_TAG} Kontak utama: ${contactLabel}.${hospitalNote}${extraUserNotes}`;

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
    is_test_mode: isNonLiveMode,
    sos_mode: effectiveMode,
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
      const withoutModePayload = { ...extendedPayload };
      delete (withoutModePayload as { sos_mode?: SOSMode }).sos_mode;
      insertRes = await supabase
        .from('sos_requests')
        .insert([withoutModePayload])
        .select('*')
        .single();
    }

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
        is_test_mode: isNonLiveMode,
        sos_mode: effectiveMode,
        selected_hospital_id: params.selectedHospitalId,
        selected_hospital_name: hospitalSimLabel,
        primary_contact_name: contactLabel,
      };
      savedToSupabase = true;
      storageMessage =
        effectiveMode === 'simulation'
          ? 'Simulasi SOS tercatat di Supabase.'
          : 'Kejadian SOS berhasil disimpan di Supabase.';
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

  // Kirim push ke SELURUH anggota grup keluarga pada mode 'family_test' & 'active'.
  // JANGAN PERNAH menganggap penyimpanan database (HTTP 201) sebagai keberhasilan pengiriman push!
  let pushAttempted = false;
  let pushSucceeded = false;
  let targetFamilyCount = 0;
  let readyFamilyCount = 0;
  let pushDispatchedCount = 0;
  let pushFailedCount = 0;
  let pushTicketIds: string[] = [];
  let failureReasons: string[] = [];
  let pushStatusMessage =
    'Mode Simulasi SOS: tidak ada notifikasi eksternal yang dikirim.';

  if (effectiveMode !== 'simulation') {
    if (!savedToSupabase || !savedRecord) {
      pushStatusMessage =
        'Notifikasi keluarga tidak dapat dikirim karena kejadian SOS belum tersimpan di Supabase.';
    } else {
      pushAttempted = true;
      try {
        const { data: fnData, error: fnError } =
          await supabase.functions.invoke('send-sos-family-push', {
            body: {
              action: 'activate',
              sosRequestId: savedRecord.id,
              sosMode: effectiveMode,
              recipientMemberIds: params.recipientMemberIds,
            },
          });

        if (fnError) {
          failureReasons = [
            fnError.message ||
              'Edge Function send-sos-family-push belum di-deploy atau tidak dapat dijangkau.',
          ];
          pushStatusMessage =
            'Kejadian SOS tersimpan, tetapi notifikasi keluarga GAGAL dikirim: layanan backend `send-sos-family-push` belum aktif/terjangkau.';
        } else {
          const parsed = (fnData ?? {}) as {
            ok?: boolean;
            sentCount?: number;
            failedCount?: number;
            targetFamilyCount?: number;
            readyFamilyCount?: number;
            notifiedUserIds?: string[];
            ticketIds?: string[];
            failureReasons?: string[];
            message?: string;
            error?: string;
          };

          targetFamilyCount =
            typeof parsed.targetFamilyCount === 'number'
              ? parsed.targetFamilyCount
              : 0;
          readyFamilyCount =
            typeof parsed.readyFamilyCount === 'number'
              ? parsed.readyFamilyCount
              : 0;
          pushDispatchedCount =
            typeof parsed.sentCount === 'number' ? parsed.sentCount : 0;
          pushFailedCount =
            typeof parsed.failedCount === 'number' ? parsed.failedCount : 0;
          pushTicketIds = Array.isArray(parsed.ticketIds)
            ? parsed.ticketIds
            : [];
          failureReasons = Array.isArray(parsed.failureReasons)
            ? parsed.failureReasons
            : parsed.error
              ? [parsed.error]
              : [];
          pushSucceeded = pushDispatchedCount > 0;

          pushStatusMessage =
            parsed.message ||
            parsed.error ||
            (pushSucceeded
              ? `Notifikasi dikirim ke ${pushDispatchedCount} perangkat anggota keluarga.`
              : 'Notifikasi belum berhasil dikirim ke perangkat anggota keluarga.');

          savedRecord = {
            ...savedRecord,
            notified_family_count: Array.isArray(parsed.notifiedUserIds)
              ? parsed.notifiedUserIds.length
              : pushDispatchedCount,
            notified_user_ids: Array.isArray(parsed.notifiedUserIds)
              ? parsed.notifiedUserIds
              : savedRecord.notified_user_ids,
          };
        }
      } catch (invokeErr: unknown) {
        const errMsg =
          invokeErr instanceof Error
            ? invokeErr.message
            : 'Edge Function send-sos-family-push belum tersedia.';
        failureReasons = [errMsg];
        pushStatusMessage = `Kejadian SOS tersimpan, tetapi pengiriman notifikasi keluarga gagal (${errMsg}).`;
      }
    }
  }

  return {
    record: savedRecord as SOSRequest,
    savedToSupabase,
    storageMessage,
    pushAttempted,
    pushSucceeded,
    targetFamilyCount,
    readyFamilyCount,
    pushDispatchedCount,
    pushFailedCount,
    pushTicketIds,
    failureReasons,
    pushStatusMessage,
  };
}

/**
 * Memeriksa status Expo Push Receipts untuk kejadian SOS tertentu melalui Edge Function.
 */
export async function checkSosPushReceipts(
  sosRequestId: string
): Promise<CheckSOSReceiptsResult> {
  try {
    const { data, error } = await supabase.functions.invoke(
      'send-sos-family-push',
      {
        body: {
          action: 'check_receipts',
          sosRequestId,
        },
      }
    );

    if (error || !data) {
      return {
        checkedCount: 0,
        okCount: 0,
        errorCount: 0,
        pendingCount: 0,
        failureReasons: [error?.message || 'Gagal memeriksa receipt push.'],
        message: 'Belum dapat memeriksa receipt pengiriman dari Expo Push API.',
      };
    }

    const parsed = data as Partial<CheckSOSReceiptsResult>;
    return {
      checkedCount: parsed.checkedCount ?? 0,
      okCount: parsed.okCount ?? 0,
      errorCount: parsed.errorCount ?? 0,
      pendingCount: parsed.pendingCount ?? 0,
      failureReasons: Array.isArray(parsed.failureReasons)
        ? parsed.failureReasons
        : [],
      message: parsed.message || 'Status receipt berhasil diperiksa.',
    };
  } catch {
    return {
      checkedCount: 0,
      okCount: 0,
      errorCount: 0,
      pendingCount: 0,
      failureReasons: ['Gagal menghubungi layanan pemeriksaan receipt.'],
      message: 'Gagal memeriksa status receipt pengiriman.',
    };
  }
}

/**
 * Mengambil riwayat log pengiriman push untuk suatu kejadian SOS (sesuai RLS).
 */
export async function getSosNotificationLogs(
  sosRequestId: string
): Promise<SOSNotificationLogEntry[]> {
  try {
    const { data, error } = await supabase
      .from('sos_notification_logs')
      .select('*')
      .eq('sos_request_id', sosRequestId)
      .order('created_at', { ascending: false });

    if (error || !Array.isArray(data)) {
      return [];
    }
    return data as SOSNotificationLogEntry[];
  } catch {
    return [];
  }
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

  // Hentikan & bersihkan notifikasi lokal status aktif SOS di perangkat pengguna (jika ada)
  if (Platform.OS !== 'web') {
    try {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      for (const req of scheduled) {
        if (
          req.identifier.toLowerCase().includes('sos') ||
          (req.content?.data as Record<string, unknown> | undefined)
            ?.screen === 'emergency-sos'
        ) {
          await Notifications.cancelScheduledNotificationAsync(req.identifier);
        }
      }
      const presented = await Notifications.getPresentedNotificationsAsync();
      for (const notif of presented) {
        if (
          notif.request.identifier.toLowerCase().includes('sos') ||
          (notif.request.content?.data as Record<string, unknown> | undefined)
            ?.screen === 'emergency-sos'
        ) {
          await Notifications.dismissNotificationAsync(
            notif.request.identifier
          );
        }
      }
    } catch {
      // Abaikan jika platform tidak mendukung pembatalan/dismissal notifikasi tertentu
    }
  }

  const effectiveRecordMode: SOSMode =
    record.sos_mode ?? (record.is_test_mode === true ? 'simulation' : 'active');
  const hadRealFamilyAlert =
    effectiveRecordMode !== 'simulation' &&
    !record.id.startsWith('sim-') &&
    ((record.notified_family_count ?? 0) > 0 ||
      (Array.isArray(record.notified_user_ids) &&
        record.notified_user_ids.length > 0));

  if (!hadRealFamilyAlert) {
    return {
      record: updated,
      notifiedFamilyCount: 0,
      familyNoticeMessage:
        effectiveRecordMode === 'simulation'
          ? 'Simulasi SOS: status diperbarui tanpa pengiriman notifikasi eksternal.'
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
          sosMode: effectiveRecordMode,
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
        `Permintaan notifikasi penghentian SOS dikirim ke layanan push untuk ${sentCount} perangkat keluarga.`,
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

  // Filter milik sendiri, yang menargetkan akun ini, atau kejadian keluarga satu grup (sudah diverifikasi RLS)
  const scoped = ((data as SOSRequest[]) || []).filter(
    (item) =>
      (item.user_id === user.id ||
        (Array.isArray(item.notified_user_ids) &&
          item.notified_user_ids.includes(user.id)) ||
        item.sos_mode === 'family_test' ||
        item.sos_mode === 'active') &&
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
