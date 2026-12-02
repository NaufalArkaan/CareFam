import { supabase } from '../lib/supabase';
import {
  CreateSOSSimulationParams,
  CreateSOSSimulationResult,
  ParsedSOSSimulationMeta,
  SOSChannel,
  SOSQueryOptions,
  SOSQueryResult,
  SOSRequest,
  SOSStatus,
  SOSStatusSummary,
  UpdateSOSStatusParams,
} from '../types/admin';

const SIMULATION_TAG = '[SIMULASI]';
const CHANNEL_FAMILY_TAG = '[JALUR:KONTAK_KELUARGA]';
const CHANNEL_AMBULANCE_TAG = '[JALUR:CARI_AMBULANS]';
const SIMULATION_PHONE_PLACEHOLDER = 'SIMULASI';

// Penyimpanan sementara di memori sesi HANYA untuk permintaan simulasi yang dibuat saat sesi berjalan
// apabila tabel public.sos_requests belum dimigrasi ke Supabase.
// Sengaja diawali array kosong (TIDAK memuat data dummy kejadian darurat nyata).
let sessionSimulationStore: SOSRequest[] = [];

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    Boolean(error.message && error.message.toLowerCase().includes('does not exist'))
  );
}

/**
 * Menyamarkan nomor kontak darurat agar nomor lengkap tidak ditampilkan bila tidak diperlukan.
 * Contoh: "0812-3456-7890" -> "0812-****-7890".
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
 * Menyusun catatan terstruktur untuk tabel public.sos_requests yang sudah ada
 * tanpa mengubah struktur kolom database maupun policy RLS.
 */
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

/**
 * Mem-parse metadata simulasi & jalur bantuan dari kolom notes/record public.sos_requests.
 */
export function parseSOSSimulationMeta(record: SOSRequest): ParsedSOSSimulationMeta {
  const rawNotes = record.notes || '';
  const hasSimTag =
    rawNotes.includes(SIMULATION_TAG) ||
    record.phone_number.toUpperCase().includes('SIMULASI');

  let channel: SOSChannel | 'unknown' = 'unknown';
  let channelLabel = 'Simulasi SOS';

  if (rawNotes.includes(CHANNEL_FAMILY_TAG)) {
    channel = 'family_contact';
    channelLabel = 'Kontak Keluarga';
  } else if (rawNotes.includes(CHANNEL_AMBULANCE_TAG)) {
    channel = 'ambulance_demo';
    channelLabel = 'Cari Ambulans';
  }

  const cleanNotes = rawNotes
    .replace(SIMULATION_TAG, '')
    .replace(CHANNEL_FAMILY_TAG, '')
    .replace(CHANNEL_AMBULANCE_TAG, '')
    .trim();

  return {
    isSimulation: hasSimTag,
    channel,
    channelLabel,
    targetLabel: record.family_member_name,
    cleanNotes:
      cleanNotes || 'Permintaan simulasi pembelajaran tanpa catatan tambahan.',
  };
}

/**
 * Label status yang jujur dan sesuai konteks mode simulasi (menggunakan nilai enum DB aktual).
 */
export function getSOSSimulationStatusLabel(status: SOSStatus): string {
  switch (status) {
    case 'active':
      return 'Simulasi Aktif';
    case 'responding':
      return 'Ditinjau Admin';
    case 'resolved':
      return 'Simulasi Selesai';
    case 'cancelled':
      return 'Dibatalkan';
  }
}

/**
 * Mencatat permintaan simulasi Emergency SOS dari sisi User ke tabel public.sos_requests.
 * - Menggunakan kolom & RLS yang sudah tersedia (auth.uid() = user_id).
 * - Tidak menyimpan nomor telepon pribadi asli (menggunakan penanda 'SIMULASI').
 * - Tidak mengirim SMS, tidak melakukan panggilan, dan tidak menghubungi layanan luar.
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
      params.channel === 'ambulance_demo' ? `${params.targetName} (SIMULASI)` : null,
  };

  try {
    const { data, error } = await supabase
      .from('sos_requests')
      .insert([payload])
      .select('*')
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        const localRecord = createLocalSimulationRecord(payload);
        sessionSimulationStore = [localRecord, ...sessionSimulationStore];
        return {
          record: localRecord,
          savedToSupabase: false,
          storageMessage:
            'Simulasi selesai dicatat pada sesi aplikasi (tabel public.sos_requests belum dimigrasi di Supabase).',
        };
      }
      throw new Error(error.message || 'Gagal mencatat permintaan simulasi ke Supabase.');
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
    if (err instanceof Error && err.message.toLowerCase().includes('does not exist')) {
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
 * Mengambil riwayat permintaan simulasi SOS milik User yang sedang login.
 * Dibatasi oleh RLS Supabase (auth.uid() = user_id) agar User hanya melihat datanya sendiri
 * serta dapat melihat perubahan status terbaru dari Admin.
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
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(15);

  if (error) {
    if (isMissingTableError(error)) {
      const userLocal = sessionSimulationStore.filter(
        (item) => item.user_id === user.id || item.user_id === null
      );
      return { records: userLocal, isSupabaseTableMissing: true };
    }
    throw new Error(error.message || 'Gagal memuat riwayat simulasi SOS.');
  }

  return {
    records: (data as SOSRequest[]) || [],
    isSupabaseTableMissing: false,
  };
}

/**
 * Mengambil daftar permintaan SOS dari tabel public.sos_requests untuk Admin SOS Monitoring.
 * Mendukung pencarian, filter kategori, filter jalur bantuan, filter status, dan pagination.
 * Tidak mengembalikan data dummy palsu jika tabel kosong.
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
    if (isMissingTableError(error)) {
      return filterSessionSimulations(
        cleanSearch,
        typeFilter,
        statusFilter,
        channelFilter,
        page,
        pageSize
      );
    }
    throw new Error(error.message || 'Gagal memuat data SOS Monitoring dari Supabase.');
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

/**
 * Mengambil detail satu permintaan SOS berdasarkan ID.
 */
export async function getSOSRequestById(id: string): Promise<SOSRequest | null> {
  const { data, error } = await supabase
    .from('sos_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) {
      return sessionSimulationStore.find((r) => r.id === id) || null;
    }
    throw new Error(error.message || 'Gagal memuat detail permintaan simulasi.');
  }

  return (data as SOSRequest) || null;
}

/**
 * Memperbarui status simulasi SOS dan catatan tinjauan Admin di Supabase.
 * Hanya diizinkan bagi Admin berdasarkan RLS policy `sos_requests_update_policy`.
 */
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
      params.dispatched_facility !== undefined ? params.dispatched_facility : null,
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
    if (isMissingTableError(error)) {
      sessionSimulationStore = sessionSimulationStore.map((r) =>
        r.id === id ? { ...r, ...updatePayload } : r
      );
      const updated = sessionSimulationStore.find((r) => r.id === id);
      if (!updated) {
        throw new Error('Data simulasi SOS tidak ditemukan pada sesi lokal.');
      }
      return updated;
    }
    throw new Error(error.message || 'Gagal memperbarui status simulasi SOS.');
  }

  const updatedRecord = data as SOSRequest;
  sessionSimulationStore = sessionSimulationStore.map((r) =>
    r.id === id ? updatedRecord : r
  );

  return updatedRecord;
}

/**
 * Menghitung total permintaan SOS aktual di Supabase untuk statistik Admin.
 */
export async function getTotalSOSCount(): Promise<number> {
  const { count, error } = await supabase
    .from('sos_requests')
    .select('*', { count: 'exact', head: true });

  if (error) {
    if (isMissingTableError(error)) {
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
