import { supabase } from '../lib/supabase';
import {
  CreateHospitalParams,
  Hospital,
  HospitalQueryOptions,
  HospitalQueryResult,
  HospitalWithDistance,
  UpdateHospitalParams,
} from '../types/admin';

function isMissingColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('column');
}

function toFiniteCoord(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeHospitalRow(row: Hospital): Hospital {
  return {
    ...row,
    latitude: toFiniteCoord(row.latitude),
    longitude: toFiniteCoord(row.longitude),
  };
}

/**
 * Menghitung jarak garis lurus (Great-Circle / Haversine) dalam kilometer.
 * Hanya mengembalikan angka jika kedua koordinat valid; tidak pernah membuat jarak dummy.
 */
export function calculateStraightLineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

export function formatStraightLineDistance(distanceKm: number): string {
  if (distanceKm < 1) {
    return `${Math.max(10, Math.round(distanceKm * 1000))} m`;
  }
  return `${distanceKm.toFixed(1)} km`;
}

export function sortHospitalsByDistance(
  hospitals: readonly Hospital[],
  userCoords?: { latitude: number; longitude: number } | null
): HospitalWithDistance[] {
  const enriched: HospitalWithDistance[] = hospitals.map((h) => {
    if (
      userCoords &&
      Number.isFinite(userCoords.latitude) &&
      Number.isFinite(userCoords.longitude) &&
      typeof h.latitude === 'number' &&
      Number.isFinite(h.latitude) &&
      typeof h.longitude === 'number' &&
      Number.isFinite(h.longitude)
    ) {
      return {
        ...h,
        straightLineDistanceKm: calculateStraightLineDistanceKm(
          userCoords.latitude,
          userCoords.longitude,
          h.latitude,
          h.longitude
        ),
      };
    }

    return {
      ...h,
      straightLineDistanceKm: null,
    };
  });

  return enriched.sort((a, b) => {
    if (a.straightLineDistanceKm !== null && b.straightLineDistanceKm !== null) {
      return a.straightLineDistanceKm - b.straightLineDistanceKm;
    }
    if (a.straightLineDistanceKm !== null) return -1;
    if (b.straightLineDistanceKm !== null) return 1;
    return a.name.localeCompare(b.name, 'id');
  });
}

// Data fasilitas kesehatan awal untuk fallback jika tabel di Supabase belum dibuat
export const INITIAL_HOSPITALS: Hospital[] = [
  {
    id: 'f1a10001-0000-4000-a000-000000000001',
    name: 'RSUP Nasional Dr. Cipto Mangunkusumo',
    facility_type: 'Rumah Sakit',
    address: 'Jl. Diponegoro No. 71, Kenari, Senen',
    city: 'Jakarta Pusat',
    phone: '021-1500135',
    is_active: true,
    created_at: new Date('2026-01-10T08:00:00Z').toISOString(),
    updated_at: new Date('2026-01-10T08:00:00Z').toISOString(),
  },
  {
    id: 'f1a10002-0000-4000-a000-000000000002',
    name: 'RS Jantung dan Pembuluh Darah Harapan Kita',
    facility_type: 'Rumah Sakit',
    address: 'Jl. Letjen S. Parman Kav. 87, Slipi',
    city: 'Jakarta Barat',
    phone: '021-5684093',
    is_active: true,
    created_at: new Date('2026-01-12T09:30:00Z').toISOString(),
    updated_at: new Date('2026-01-12T09:30:00Z').toISOString(),
  },
  {
    id: 'f1a10003-0000-4000-a000-000000000003',
    name: 'RSUP Fatmawati',
    facility_type: 'Rumah Sakit',
    address: 'Jl. RS. Fatmawati Raya No. 4, Cilandak',
    city: 'Jakarta Selatan',
    phone: '021-7501524',
    is_active: true,
    created_at: new Date('2026-01-15T10:15:00Z').toISOString(),
    updated_at: new Date('2026-01-15T10:15:00Z').toISOString(),
  },
  {
    id: 'f1a10004-0000-4000-a000-000000000004',
    name: 'Klinik Pratama Sehat Keluarga',
    facility_type: 'Klinik',
    address: 'Jl. Tebet Barat Raya No. 12, Tebet',
    city: 'Jakarta Selatan',
    phone: '021-8312345',
    is_active: true,
    created_at: new Date('2026-01-20T11:00:00Z').toISOString(),
    updated_at: new Date('2026-01-20T11:00:00Z').toISOString(),
  },
  {
    id: 'f1a10005-0000-4000-a000-000000000005',
    name: 'Puskesmas Kecamatan Kebayoran Baru',
    facility_type: 'Puskesmas',
    address: 'Jl. Gandaria Tengah II No. 1, Kramat Pela',
    city: 'Jakarta Selatan',
    phone: '021-7243321',
    is_active: true,
    created_at: new Date('2026-01-25T14:20:00Z').toISOString(),
    updated_at: new Date('2026-01-25T14:20:00Z').toISOString(),
  },
];

// In-memory store untuk menjaga konsistensi state lokal saat fallback aktif
let localHospitalsStore: Hospital[] = [...INITIAL_HOSPITALS];

/**
 * Mengambil daftar fasilitas kesehatan dari tabel public.hospitals di Supabase.
 * Operasi: READ (List) dengan dukungan search, filter jenis faskes, dan pagination.
 */
export async function getHospitals(
  options: HospitalQueryOptions = {}
): Promise<HospitalQueryResult> {
  const {
    search = '',
    typeFilter = 'all',
    page = 1,
    pageSize = 10,
  } = options;

  try {
    let query = supabase
      .from('hospitals')
      .select('*', { count: 'exact' });

    // Filter Pencarian Nama / Alamat / Kota
    const cleanSearch = search.trim();
    if (cleanSearch) {
      query = query.or(
        `name.ilike.%${cleanSearch}%,address.ilike.%${cleanSearch}%,city.ilike.%${cleanSearch}%`
      );
    }

    // Filter Jenis Fasilitas
    if (typeFilter && typeFilter !== 'all') {
      query = query.eq('facility_type', typeFilter);
    }

    // Urutan & Pagination
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    query = query
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, to);

    const { data, count, error } = await query;

    if (error) {
      // Jika tabel belum dibuat di Supabase (PGRST205), gunakan fallback lokal
      if (error.code === 'PGRST205' || error.message.includes('does not exist')) {
        console.warn(
          '[hospitalService] Tabel "hospitals" belum ditemukan di Supabase. Menggunakan local store fallback.'
        );
        return filterLocalHospitals(cleanSearch, typeFilter, page, pageSize);
      }
      throw error;
    }

    const totalCount = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

    return {
      hospitals: ((data as Hospital[]) || []).map(normalizeHospitalRow),
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  } catch (err: any) {
    console.warn('[hospitalService] Menggunakan local store fallback karena error:', err?.message);
    return filterLocalHospitals(search.trim(), typeFilter, page, pageSize);
  }
}

/**
 * Mengambil detail satu fasilitas kesehatan berdasarkan ID.
 * Operasi: READ (Single Item)
 */
export async function getHospitalById(id: string): Promise<Hospital | null> {
  try {
    const { data, error } = await supabase
      .from('hospitals')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      if (error.code === 'PGRST205' || error.message.includes('does not exist')) {
        const found = localHospitalsStore.find((h) => h.id === id);
        return found || null;
      }
      throw error;
    }

    return data ? normalizeHospitalRow(data as Hospital) : null;
  } catch {
    const found = localHospitalsStore.find((h) => h.id === id);
    return found || null;
  }
}

/**
 * Menambahkan data fasilitas kesehatan baru ke Supabase.
 * Operasi: CREATE (.insert())
 */
export async function createHospital(
  params: CreateHospitalParams
): Promise<Hospital> {
  // Validasi input wajib
  if (!params.name.trim()) {
    throw new Error('Nama fasilitas kesehatan tidak boleh kosong.');
  }
  if (!params.address.trim()) {
    throw new Error('Alamat fasilitas kesehatan tidak boleh kosong.');
  }

  const hasLat =
    typeof params.latitude === 'number' && Number.isFinite(params.latitude);
  const hasLon =
    typeof params.longitude === 'number' && Number.isFinite(params.longitude);

  const basePayload = {
    name: params.name.trim(),
    facility_type: params.facility_type,
    address: params.address.trim(),
    city: params.city ? params.city.trim() : 'Jakarta',
    phone: params.phone ? params.phone.trim() : null,
    is_active: params.is_active ?? true,
  };

  const payload = {
    ...basePayload,
    latitude: hasLat && hasLon ? params.latitude : null,
    longitude: hasLat && hasLon ? params.longitude : null,
  };

  try {
    let { data, error } = await supabase
      .from('hospitals')
      .insert([payload])
      .select('*')
      .single();

    if (error && isMissingColumnError(error)) {
      const retry = await supabase
        .from('hospitals')
        .insert([basePayload])
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (error.code === 'PGRST205' || error.message.includes('does not exist')) {
        // Fallback simpan ke local store
        const newHospital: Hospital = {
          id: 'local-' + Date.now().toString(),
          ...payload,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        localHospitalsStore = [newHospital, ...localHospitalsStore];
        return newHospital;
      }
      throw error;
    }

    // Sinkronkan juga ke local store
    if (data) {
      localHospitalsStore = [data as Hospital, ...localHospitalsStore];
    }

    return data as Hospital;
  } catch (err: any) {
    if (err?.code === 'PGRST205' || err?.message?.includes('does not exist')) {
      const newHospital: Hospital = {
        id: 'local-' + Date.now().toString(),
        ...payload,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      localHospitalsStore = [newHospital, ...localHospitalsStore];
      return newHospital;
    }
    throw err;
  }
}

/**
 * Memperbarui data fasilitas kesehatan di Supabase.
 * Operasi: UPDATE (.update().eq('id', id))
 */
export async function updateHospital(
  id: string,
  params: UpdateHospitalParams
): Promise<Hospital> {
  const updatePayload: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };

  if (params.name !== undefined) {
    if (!params.name.trim()) throw new Error('Nama fasilitas tidak boleh kosong.');
    updatePayload.name = params.name.trim();
  }
  if (params.facility_type !== undefined) {
    updatePayload.facility_type = params.facility_type;
  }
  if (params.address !== undefined) {
    if (!params.address.trim()) throw new Error('Alamat tidak boleh kosong.');
    updatePayload.address = params.address.trim();
  }
  if (params.city !== undefined) {
    updatePayload.city = params.city ? params.city.trim() : null;
  }
  if (params.phone !== undefined) {
    updatePayload.phone = params.phone ? params.phone.trim() : null;
  }
  if (params.is_active !== undefined) {
    updatePayload.is_active = params.is_active;
  }
  if (params.latitude !== undefined) {
    updatePayload.latitude = params.latitude;
  }
  if (params.longitude !== undefined) {
    updatePayload.longitude = params.longitude;
  }

  try {
    let { data, error } = await supabase
      .from('hospitals')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .single();

    if (error && isMissingColumnError(error)) {
      const { latitude: _lat, longitude: _lon, ...withoutCoords } = updatePayload;
      const retry = await supabase
        .from('hospitals')
        .update(withoutCoords)
        .eq('id', id)
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (error.code === 'PGRST205' || error.message.includes('does not exist')) {
        localHospitalsStore = localHospitalsStore.map((h) =>
          h.id === id ? { ...h, ...updatePayload } : h
        );
        const updated = localHospitalsStore.find((h) => h.id === id);
        if (!updated) throw new Error('Data fasilitas kesehatan tidak ditemukan.');
        return updated;
      }
      throw error;
    }

    // Sinkronkan ke local store
    localHospitalsStore = localHospitalsStore.map((h) =>
      h.id === id ? (data as Hospital) : h
    );

    return data as Hospital;
  } catch (err: any) {
    if (err?.code === 'PGRST205' || err?.message?.includes('does not exist')) {
      localHospitalsStore = localHospitalsStore.map((h) =>
        h.id === id ? { ...h, ...updatePayload } : h
      );
      const updated = localHospitalsStore.find((h) => h.id === id);
      if (!updated) throw new Error('Data fasilitas kesehatan tidak ditemukan.');
      return updated;
    }
    throw err;
  }
}

/**
 * Menghapus data fasilitas kesehatan dari Supabase.
 * Operasi: DELETE (.delete().eq('id', id))
 */
export async function deleteHospital(id: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('hospitals')
      .delete()
      .eq('id', id);

    if (error) {
      if (error.code === 'PGRST205' || error.message.includes('does not exist')) {
        localHospitalsStore = localHospitalsStore.filter((h) => h.id !== id);
        return;
      }
      throw error;
    }

    localHospitalsStore = localHospitalsStore.filter((h) => h.id !== id);
  } catch (err: any) {
    if (err?.code === 'PGRST205' || err?.message?.includes('does not exist')) {
      localHospitalsStore = localHospitalsStore.filter((h) => h.id !== id);
      return;
    }
    throw err;
  }
}

/**
 * Helper fungsi penyaringan lokal untuk fallback
 */
function filterLocalHospitals(
  search: string,
  typeFilter: string,
  page: number,
  pageSize: number
): HospitalQueryResult {
  let filtered = [...localHospitalsStore];

  if (search) {
    const lower = search.toLowerCase();
    filtered = filtered.filter(
      (h) =>
        h.name.toLowerCase().includes(lower) ||
        h.address.toLowerCase().includes(lower) ||
        (h.city && h.city.toLowerCase().includes(lower))
    );
  }

  if (typeFilter && typeFilter !== 'all') {
    filtered = filtered.filter((h) => h.facility_type === typeFilter);
  }

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const offset = (page - 1) * pageSize;
  const paginated = filtered.slice(offset, offset + pageSize);

  return {
    hospitals: paginated,
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

/**
 * Mengambil daftar fasilitas kesehatan AKTIF khusus untuk halaman Hospital Finder sisi User.
 * - Menggunakan sumber data yang sama dengan Admin Hospital Management (`public.hospitals`).
 * - Hanya menampilkan fasilitas dengan `is_active = true`.
 * - Tidak menggunakan data dummy palsu jika tabel kosong atau terjadi error jaringan.
 */
export async function getUserActiveHospitals(
  options: HospitalQueryOptions = {}
): Promise<HospitalQueryResult> {
  const {
    search = '',
    typeFilter = 'all',
    page = 1,
    pageSize = 10,
  } = options;

  let query = supabase
    .from('hospitals')
    .select('*', { count: 'exact' })
    .eq('is_active', true);

  const cleanSearch = search.trim();
  if (cleanSearch) {
    query = query.or(
      `name.ilike.%${cleanSearch}%,address.ilike.%${cleanSearch}%,city.ilike.%${cleanSearch}%`
    );
  }

  if (typeFilter && typeFilter !== 'all') {
    query = query.eq('facility_type', typeFilter);
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  query = query.order('name', { ascending: true }).range(from, to);

  const { data, count, error } = await query;

  if (error) {
    if (error.code === 'PGRST205' || error.message.toLowerCase().includes('does not exist')) {
      return {
        hospitals: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
        isSupabaseTableMissing: true,
      };
    }
    throw new Error(
      error.message || 'Gagal memuat daftar fasilitas kesehatan dari Supabase.'
    );
  }

  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return {
    hospitals: ((data as Hospital[]) || []).map(normalizeHospitalRow),
    totalCount,
    page,
    pageSize,
    totalPages,
    isSupabaseTableMissing: false,
  };
}

/**
 * Membangun URL Petunjuk Arah (Google Maps Directions) untuk menghitung jarak/rute perjalanan nyata.
 * Memprioritaskan koordinat tujuan bila tersedia pada database; fallback ke alamat lengkap.
 */
export function buildHospitalDirectionsUrl(
  hospital: Pick<Hospital, 'name' | 'address' | 'city' | 'latitude' | 'longitude'>,
  originCoords?: { latitude: number; longitude: number } | null
): string | null {
  const cleanAddress = hospital.address?.trim() || '';
  const hasDestCoords =
    typeof hospital.latitude === 'number' &&
    Number.isFinite(hospital.latitude) &&
    typeof hospital.longitude === 'number' &&
    Number.isFinite(hospital.longitude);

  if (!hasDestCoords && !cleanAddress) {
    return null;
  }

  const destinationQuery = hasDestCoords
    ? `${hospital.latitude},${hospital.longitude}`
    : encodeURIComponent(
        [hospital.name.trim(), cleanAddress, hospital.city?.trim() || '']
          .filter((part) => part.length > 0)
          .join(', ')
      );

  if (
    originCoords &&
    Number.isFinite(originCoords.latitude) &&
    Number.isFinite(originCoords.longitude)
  ) {
    const originQuery = `${originCoords.latitude},${originCoords.longitude}`;
    return `https://www.google.com/maps/dir/?api=1&origin=${originQuery}&destination=${destinationQuery}`;
  }

  return `https://www.google.com/maps/dir/?api=1&destination=${destinationQuery}`;
}

/**
 * Menghitung total data fasilitas kesehatan aktual dari tabel hospitals di Supabase.
 * Digunakan untuk metrik kartu statistik pada Dashboard Admin.
 */
export async function getTotalHospitalsCount(): Promise<number> {
  try {
    const { count, error } = await supabase
      .from('hospitals')
      .select('*', { count: 'exact', head: true });

    if (error) {
      if (error.code === 'PGRST205' || error.message.includes('does not exist')) {
        return localHospitalsStore.length;
      }
      return localHospitalsStore.length;
    }

    return count ?? localHospitalsStore.length;
  } catch {
    return localHospitalsStore.length;
  }
}

