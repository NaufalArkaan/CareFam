import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { FamilyMember } from '../types';

const MONITORED_MEMBER_STORAGE_PREFIX = 'carefam_monitored_member_v1_';
const MONITORED_NONE_SENTINEL = '__NONE__';

const monitoredMemberListeners = new Set<() => void>();
const familyMembershipListeners = new Set<() => void>();

export function subscribeFamilyMembershipChanged(listener: () => void): () => void {
  familyMembershipListeners.add(listener);
  return () => {
    familyMembershipListeners.delete(listener);
  };
}

function notifyFamilyMembershipChanged(): void {
  familyMembershipListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Abaikan error listener individual
    }
  });
}

export function subscribeMonitoredFamilyMember(listener: () => void): () => void {
  monitoredMemberListeners.add(listener);
  return () => {
    monitoredMemberListeners.delete(listener);
  };
}

function notifyMonitoredMemberSubscribers(): void {
  monitoredMemberListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Abaikan error listener individual
    }
  });
}

function getMonitoredCacheKey(userId: string): string {
  const cleaned = userId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36) || 'default';
  return `${MONITORED_MEMBER_STORAGE_PREFIX}${cleaned}`;
}

async function readMonitoredStorage(key: string): Promise<string | null> {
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

async function writeMonitoredStorage(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
      return;
    }
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Abaikan kegagalan cache lokal
  }
}

/**
 * Memuat ID anggota keluarga yang sedang dipantau untuk akun pengguna aktif.
 * - Mengembalikan `null` jika pengguna secara eksplisit menonaktifkan pemantauan
 *   (TIDAK otomatis memilih anggota lain).
 * - Mengembalikan `undefined` hanya jika belum pernah ada preferensi tersimpan.
 */
export async function loadMonitoredFamilyMemberId(
  userId: string
): Promise<string | null | undefined> {
  if (!userId.trim()) return null;

  try {
    const { data, error } = await supabase
      .from('user_notification_preferences')
      .select('monitored_family_member_id')
      .eq('user_id', userId)
      .maybeSingle();

    if (!error && data && 'monitored_family_member_id' in data) {
      const dbId = (data as { monitored_family_member_id?: string | null })
        .monitored_family_member_id ?? null;
      await writeMonitoredStorage(
        getMonitoredCacheKey(userId),
        dbId ?? MONITORED_NONE_SENTINEL
      );
      return dbId;
    }
  } catch {
    // Fallback ke cache lokal bila kolom migrasi 10 belum diterapkan
  }

  const cached = await readMonitoredStorage(getMonitoredCacheKey(userId));
  if (cached === null) return undefined;
  if (cached === MONITORED_NONE_SENTINEL) return null;
  return cached;
}

/**
 * Menyimpan atau menonaktifkan (`memberId = null`) profil anggota keluarga yang dipantau.
 * Menonaktifkan pemantauan TIDAK menghapus anggota keluarga, rekam medis, atau pengingat.
 */
export async function saveMonitoredFamilyMemberId(
  userId: string,
  memberId: string | null
): Promise<string | null> {
  const normalized = memberId && memberId.trim() ? memberId.trim() : null;

  if (userId.trim()) {
    await writeMonitoredStorage(
      getMonitoredCacheKey(userId),
      normalized ?? MONITORED_NONE_SENTINEL
    );

    try {
      await supabase.from('user_notification_preferences').upsert(
        {
          user_id: userId,
          monitored_family_member_id: normalized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
    } catch {
      // Cache lokal tetap menyimpan status bila kolom migrasi 10 belum tersedia
    }
  }

  notifyMonitoredMemberSubscribers();
  return normalized;
}

export interface DbFamilyMember {
  id: string;
  family_id: string;
  user_id: string | null;
  member_role?: 'owner' | 'member' | null;
  name: string;
  birth_date: string | null;
  gender: string | null;
  relationship: string;
  blood_type: string | null;
  emergency_contact: string | null;
  allergies: string | null;
  created_at: string;
  updated_at: string;
}

export function resolveEffectiveMemberRole(
  member: Pick<FamilyMember, 'familyId' | 'userId' | 'memberRole'>,
  groups: FamilyGroupSummary[]
): 'owner' | 'member' {
  if (member.memberRole === 'owner') return 'owner';
  if (member.userId && member.familyId) {
    const grp = groups.find((g) => g.id === member.familyId);
    if (grp && grp.createdBy === member.userId) return 'owner';
  }
  return 'member';
}

export function isFamilyOwnerInGroups(
  familyId: string | undefined,
  groups: FamilyGroupSummary[]
): boolean {
  if (!familyId) return false;
  return groups.some((g) => g.id === familyId && g.isOwner);
}

/**
 * Menentukan apakah pengguna aktif berhak mengedit profil & hubungan anggota tertentu:
 * - Pemilik grup (owner) dapat mengedit profil anggota dalam grupnya.
 * - Anggota biasa (member) HANYA dapat mengedit profil miliknya sendiri (userId === activeUserId).
 */
export function canEditFamilyMember(
  member: Pick<FamilyMember, 'familyId' | 'userId'>,
  activeUserId: string,
  groups: FamilyGroupSummary[]
): boolean {
  if (!activeUserId) return false;
  if (member.userId && member.userId === activeUserId) return true;
  return isFamilyOwnerInGroups(member.familyId, groups);
}

/**
 * Menentukan apakah pengguna aktif berhak mengeluarkan/menghapus anggota dari grup:
 * - Hanya pemilik grup (owner) yang boleh mengeluarkan anggota lain (bukan dirinya sendiri).
 */
export function canRemoveFamilyMember(
  member: Pick<FamilyMember, 'familyId' | 'userId' | 'memberRole'>,
  activeUserId: string,
  groups: FamilyGroupSummary[]
): boolean {
  if (!activeUserId) return false;
  if (!isFamilyOwnerInGroups(member.familyId, groups)) return false;
  if (member.userId && member.userId === activeUserId) return false;
  if (resolveEffectiveMemberRole(member, groups) === 'owner') return false;
  return true;
}

export interface UserDashboardData {
  email: string;
  callsign: string;
  fullName: string;
  phoneNumber?: string | null;
  avatarUrl?: string | null;
  memberCount: number;
  isLoading: boolean;
}

/**
 * Mengambil data profil dan statistik pengguna aktif untuk Dashboard User
 */
export async function getUserDashboardData(): Promise<UserDashboardData> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return {
        email: 'user@carefam.test',
        callsign: 'Pengguna',
        fullName: 'Pengguna CareFam',
        memberCount: 0,
        isLoading: false,
      };
    }

    // Ambil data profil dari public.profiles
    const { data: profile } = await supabase
      .from('profiles')
      .select('callsign, full_name, phone_number, avatar_url')
      .eq('id', user.id)
      .maybeSingle();

    // Hitung anggota keluarga yang dapat diakses oleh pengguna ini
    const { count } = await supabase
      .from('family_members')
      .select('*', { count: 'exact', head: true });

    const callsign =
      profile?.callsign ||
      user.user_metadata?.callsign ||
      (user.email ? user.email.split('@')[0] : 'Keluarga');
    const fullName =
      profile?.full_name ||
      user.user_metadata?.full_name ||
      callsign;
    const phoneNumber =
      profile?.phone_number ||
      (typeof user.user_metadata?.phone_number === 'string'
        ? user.user_metadata.phone_number
        : null);
    const avatarUrl =
      profile?.avatar_url ||
      (typeof user.user_metadata?.avatar_url === 'string'
        ? user.user_metadata.avatar_url
        : null);

    return {
      email: user.email || 'user@carefam.test',
      callsign,
      fullName,
      phoneNumber,
      avatarUrl,
      memberCount: count ?? 0,
      isLoading: false,
    };
  } catch (error) {
    console.warn('[familyService] Gagal mengambil data user dashboard:', error);
    return {
      email: 'user@carefam.test',
      callsign: 'Pengguna',
      fullName: 'Pengguna CareFam',
      memberCount: 0,
      isLoading: false,
    };
  }
}

/**
 * Mengambil daftar anggota keluarga aktual dari Supabase
 */
export async function getFamilyMembers(): Promise<FamilyMember[]> {
  try {
    const { data, error } = await supabase
      .from('family_members')
      .select('*')
      .order('created_at', { ascending: true });

    if (error) {
      console.warn('[familyService] Gagal memuat anggota keluarga:', error.message);
      return [];
    }

    if (!data || data.length === 0) {
      return [];
    }

    const mapped: FamilyMember[] = data.map((item: DbFamilyMember) => ({
      id: item.id,
      familyId: item.family_id,
      userId: item.user_id,
      memberRole: item.member_role === 'owner' ? 'owner' : 'member',
      name: item.name,
      birthDate: item.birth_date || '',
      relationship: item.relationship,
      emergencyContact: item.emergency_contact || undefined,
      gender: item.gender || undefined,
      bloodType: item.blood_type || undefined,
      allergies: item.allergies || undefined,
    }));

    // Cegah tampilan profil ganda apabila akun yang sama tergabung pada family_id yang sama
    const seenIds = new Set<string>();
    const seenLinkedKey = new Set<string>();
    return mapped.filter((member) => {
      if (seenIds.has(member.id)) return false;
      seenIds.add(member.id);
      if (member.userId && member.familyId) {
        const key = `${member.familyId}::${member.userId}`;
        if (seenLinkedKey.has(key)) return false;
        seenLinkedKey.add(key);
      }
      return true;
    });
  } catch (err) {
    console.error('[familyService] Kesalahan tak terduga:', err);
    return [];
  }
}

/**
 * Mengambil rincian detail 1 anggota keluarga berdasarkan ID dari Supabase
 */
export async function getFamilyMemberDetail(id: string): Promise<FamilyMember | null> {
  try {
    const { data, error } = await supabase
      .from('family_members')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return {
      id: data.id,
      familyId: data.family_id,
      userId: data.user_id,
      memberRole: data.member_role === 'owner' ? 'owner' : 'member',
      name: data.name,
      birthDate: data.birth_date || '',
      relationship: data.relationship,
      emergencyContact: data.emergency_contact || undefined,
      gender: data.gender || undefined,
      bloodType: data.blood_type || undefined,
      allergies: data.allergies || undefined,
    };
  } catch (err) {
    console.error('[familyService] Gagal memuat detail anggota:', err);
    return null;
  }
}

/**
 * Mengekstrak pesan error asli dari Error JS maupun objek PostgREST/Supabase
 * (yang bukan instanceof Error) sehingga error tidak pernah tertutup pesan generik.
 */
export function extractSupabaseErrorMessage(
  err: unknown,
  fallback = 'Terjadi kesalahan saat mengakses database Supabase.'
): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (typeof err === 'object' && err !== null) {
    const obj = err as {
      code?: string;
      message?: string;
      details?: string;
      hint?: string;
    };
    const code = obj.code ?? '';
    const msg = (obj.message ?? '').trim();

    if (code === 'PGRST116') {
      return 'Perubahan tidak dapat diterapkan karena kebijakan hak akses database (RLS) menolak baris tersebut atau data tidak ditemukan. Pastikan Anda memiliki izin edit dan Migration 18 telah diterapkan di Supabase.';
    }
    if (code === '42501' || msg.toLowerCase().includes('row-level security')) {
      return 'Akses ditolak oleh kebijakan keamanan (RLS) Supabase. Pastikan akun Anda memiliki hak akses pada grup keluarga ini dan migration 18 sudah diterapkan.';
    }
    if (code === '23503') {
      return 'Relasi data profil/keluarga belum lengkap di database (23503). Coba simpan ulang atau jalankan migration 16.';
    }
    if (code === '22008' || code === '22007') {
      return 'Format tanggal lahir tidak valid pada kalender (gunakan YYYY-MM-DD, mis. 1990-05-14).';
    }
    if (code === '22001') {
      return 'Salah satu isian melebihi batas panjang karakter yang diizinkan database.';
    }
    if (code === '23514') {
      return msg || 'Data tidak memenuhi aturan validasi database (periksa tanggal lahir, golongan darah, atau jenis kelamin).';
    }
    if (msg) {
      return code ? `${msg} (${code})` : msg;
    }
  }
  return fallback;
}

export function validateBirthDateString(rawDate: string): {
  valid: boolean;
  error?: string;
} {
  const trimmed = rawDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      error: 'Format tanggal lahir harus YYYY-MM-DD (contoh: 1990-05-14).',
    };
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);

  if (year < 1900) {
    return { valid: false, error: 'Tahun lahir harus 1900 atau lebih baru.' };
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { valid: false, error: 'Tanggal lahir tidak valid pada kalender.' };
  }

  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return { valid: false, error: 'Tanggal lahir tidak valid pada kalender.' };
  }

  const today = new Date();
  today.setHours(23, 59, 59, 999);
  if (parsed.getTime() > today.getTime()) {
    return {
      valid: false,
      error: 'Tanggal lahir tidak boleh berada di masa depan.',
    };
  }

  return { valid: true };
}

export interface FamilyGroupSummary {
  id: string;
  familyName: string;
  createdBy: string;
  isOwner: boolean;
  totalMembers: number;
  linkedAccounts: number;
  createdAt: string;
}

export function buildFamilyInviteLink(inviteCode: string): string {
  return `carefam://family?inviteCode=${encodeURIComponent(inviteCode.trim().toUpperCase())}`;
}

/**
 * Memastikan akun aktif memiliki baris public.profiles, grup keluarga,
 * serta keanggotaan dirinya sendiri pada family_members.
 */
export async function ensureMyFamilyGroup(
  familyName?: string
): Promise<{ id: string; familyName: string }> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Sesi autentikasi tidak ditemukan. Silakan login kembali.');
  }

  const cleanGroupName = familyName?.trim() || null;

  // Jalur utama: gunakan RPC atomik Migration 16 bila tersedia
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'ensure_my_family_group',
    { p_family_name: cleanGroupName }
  );

  if (!rpcError && rpcData) {
    const row = rpcData as { id: string; family_name?: string };
    return {
      id: row.id,
      familyName: row.family_name || 'Keluarga CareFam',
    };
  }

  // Fallback jika migration 16 belum dijalankan di Supabase:
  // 1. Pastikan baris public.profiles ada agar FK families.created_by tidak gagal (23503)
  const fallbackName =
    (typeof user.user_metadata?.full_name === 'string' &&
      user.user_metadata.full_name.trim()) ||
    (typeof user.user_metadata?.callsign === 'string' &&
      user.user_metadata.callsign.trim()) ||
    (user.email ? user.email.split('@')[0] : 'Keluarga');

  const { data: existingProfile } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', user.id)
    .maybeSingle();

  if (!existingProfile) {
    const { error: profErr } = await supabase.from('profiles').insert({
      id: user.id,
      callsign: fallbackName.split(/\s+/)[0].slice(0, 50) || 'Keluarga',
      full_name: fallbackName.slice(0, 100),
      role: 'user',
    });
    if (profErr && profErr.code !== '23505') {
      throw new Error(
        extractSupabaseErrorMessage(
          profErr,
          'Gagal menyiapkan profil akun di database.'
        )
      );
    }
  }

  // 2. Cari grup milik sendiri terlebih dahulu (pakai limit(1) agar aman jika ada >1 baris)
  const { data: ownedList } = await supabase
    .from('families')
    .select('id, family_name')
    .eq('created_by', user.id)
    .order('created_at', { ascending: true })
    .limit(1);

  if (ownedList && ownedList.length > 0) {
    const existing = ownedList[0] as { id: string; family_name: string };
    if (cleanGroupName) {
      await supabase
        .from('families')
        .update({ family_name: cleanGroupName.slice(0, 100) })
        .eq('id', existing.id);
      return { id: existing.id, familyName: cleanGroupName };
    }
    return { id: existing.id, familyName: existing.family_name };
  }

  // 3. Jika tidak punya grup sendiri & tidak eksplisit membuat grup baru, gunakan grup tempat ia bergabung
  if (!cleanGroupName) {
    const { data: memberRows } = await supabase
      .from('family_members')
      .select('family_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .limit(1);

    if (memberRows && memberRows.length > 0) {
      const joinedFamilyId = (memberRows[0] as { family_id: string }).family_id;
      const { data: famRow } = await supabase
        .from('families')
        .select('id, family_name')
        .eq('id', joinedFamilyId)
        .maybeSingle();
      return {
        id: joinedFamilyId,
        familyName:
          (famRow as { family_name?: string } | null)?.family_name ||
          'Grup Keluarga',
      };
    }
  }

  // 4. Buat grup keluarga baru
  const defaultFamilyName =
    cleanGroupName || `Keluarga ${fallbackName.split(/\s+/)[0] || 'Saya'}`;
  const { data: newFamily, error: famError } = await supabase
    .from('families')
    .insert({
      family_name: defaultFamilyName.slice(0, 100),
      created_by: user.id,
    })
    .select('id, family_name')
    .single();

  if (famError || !newFamily) {
    throw new Error(
      extractSupabaseErrorMessage(
        famError,
        'Gagal membuat grup keluarga baru di database.'
      )
    );
  }

  return {
    id: (newFamily as { id: string }).id,
    familyName: (newFamily as { family_name: string }).family_name,
  };
}

export async function getMyFamilyGroups(): Promise<FamilyGroupSummary[]> {
  try {
    const { data, error } = await supabase.rpc('get_my_family_groups');
    if (!error && Array.isArray(data)) {
      return data.map((row: Record<string, unknown>) => ({
        id: String(row.id),
        familyName: String(row.family_name || 'Keluarga CareFam'),
        createdBy: String(row.created_by || ''),
        isOwner: row.is_owner === true,
        totalMembers: Number(row.total_members ?? 0),
        linkedAccounts: Number(row.linked_accounts ?? 0),
        createdAt: String(row.created_at || ''),
      }));
    }

    // Fallback query langsung bila migration 16 belum dijalankan
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return [];

    const { data: famRows } = await supabase
      .from('families')
      .select('id, family_name, created_by, created_at')
      .order('created_at', { ascending: true });

    if (!famRows) return [];

    return famRows.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      familyName: String(row.family_name || 'Keluarga CareFam'),
      createdBy: String(row.created_by || ''),
      isOwner: String(row.created_by) === user.id,
      totalMembers: 0,
      linkedAccounts: 0,
      createdAt: String(row.created_at || ''),
    }));
  } catch {
    return [];
  }
}

export async function leaveFamilyGroup(familyId: string): Promise<void> {
  const { error } = await supabase.rpc('leave_family_group', {
    p_family_id: familyId,
  });

  if (error) {
    if (isInvitationSchemaMissing(error)) {
      throw new Error(
        'Fitur keluar grup memerlukan migration supabase/sql/18_family_member_roles_rls_and_group_governance.sql.'
      );
    }
    throw new Error(
      extractSupabaseErrorMessage(error, 'Gagal keluar dari grup keluarga.')
    );
  }
  notifyFamilyMembershipChanged();
}

export async function transferFamilyOwnership(
  familyId: string,
  newOwnerUserId: string
): Promise<void> {
  if (!familyId.trim() || !newOwnerUserId.trim()) {
    throw new Error('Pilih anggota terhubung yang akan menjadi pemilik grup baru.');
  }

  const { error } = await supabase.rpc('transfer_family_ownership', {
    p_family_id: familyId,
    p_new_owner_user_id: newOwnerUserId,
  });

  if (error) {
    if (isInvitationSchemaMissing(error)) {
      throw new Error(
        'Fitur pengalihan kepemilikan memerlukan migration supabase/sql/18_family_member_roles_rls_and_group_governance.sql di Supabase.'
      );
    }
    throw new Error(
      extractSupabaseErrorMessage(
        error,
        'Gagal mengalihkan kepemilikan grup keluarga.'
      )
    );
  }

  notifyFamilyMembershipChanged();
}

export async function removeFamilyMemberFromGroup(
  familyMemberId: string
): Promise<void> {
  const { error } = await supabase.rpc('remove_family_member_from_group', {
    p_family_member_id: familyMemberId,
  });

  if (error) {
    if (isInvitationSchemaMissing(error)) {
      await deleteFamilyMember(familyMemberId);
      notifyFamilyMembershipChanged();
      return;
    }
    throw new Error(
      extractSupabaseErrorMessage(
        error,
        'Gagal mengeluarkan anggota dari grup keluarga.'
      )
    );
  }
  notifyFamilyMembershipChanged();
}

/**
 * Menyimpan anggota keluarga baru (profil tanggungan atau anggota baru) ke database Supabase.
 * - Memastikan profil & grup keluarga pengguna sudah siap (tanpa error FK 23503 atau PGRST116).
 * - Memvalidasi tanggal lahir & panjang field sebelum INSERT.
 * - Selalu melempar Error standar berisi pesan asli dari Supabase.
 */
export async function addFamilyMemberToDatabase(params: {
  name: string;
  birthDate: string;
  relationship: string;
  emergencyContact?: string;
  gender?: string;
  bloodType?: string;
  allergies?: string;
}): Promise<FamilyMember> {
  const cleanName = params.name.trim();
  const cleanRel = params.relationship.trim();
  const cleanBirthDate = params.birthDate.trim();
  const cleanEmergency = params.emergencyContact?.trim() || null;

  if (!cleanName || !cleanRel || !cleanBirthDate) {
    throw new Error(
      'Nama lengkap, tanggal lahir, dan hubungan keluarga wajib diisi.'
    );
  }

  const birthCheck = validateBirthDateString(cleanBirthDate);
  if (!birthCheck.valid) {
    throw new Error(birthCheck.error || 'Format tanggal lahir tidak valid.');
  }

  if (cleanEmergency && cleanEmergency.length > 25) {
    throw new Error('Nomor kontak darurat maksimal 25 karakter.');
  }

  // 1. Pastikan grup keluarga pengguna tersedia
  const family = await ensureMyFamilyGroup();
  const groups = await getMyFamilyGroups();
  if (groups.length > 0 && !isFamilyOwnerInGroups(family.id, groups)) {
    throw new Error(
      'Hanya pemilik grup keluarga yang dapat menambahkan profil anggota baru ke grup ini.'
    );
  }

  // 2. Masukkan data anggota keluarga ke grup tersebut
  const { data: newMember, error } = await supabase
    .from('family_members')
    .insert({
      family_id: family.id,
      name: cleanName.slice(0, 100),
      birth_date: cleanBirthDate,
      relationship: cleanRel.slice(0, 50),
      emergency_contact: cleanEmergency,
      gender: params.gender || null,
      blood_type: params.bloodType || null,
      allergies: params.allergies?.trim() || null,
    })
    .select('*')
    .single();

  if (error || !newMember) {
    throw new Error(
      extractSupabaseErrorMessage(
        error,
        'Gagal menyimpan anggota keluarga ke database.'
      )
    );
  }

  return {
    id: newMember.id,
    familyId: newMember.family_id,
    userId: newMember.user_id,
    memberRole: newMember.member_role === 'owner' ? 'owner' : 'member',
    name: newMember.name,
    birthDate: newMember.birth_date || '',
    relationship: newMember.relationship,
    emergencyContact: newMember.emergency_contact || undefined,
    gender: newMember.gender || undefined,
    bloodType: newMember.blood_type || undefined,
    allergies: newMember.allergies || undefined,
  };
}

/**
 * Memperbarui data profil dan hubungan anggota keluarga di Supabase berdasarkan ID.
 * - Memvalidasi otorisasi (pemilik grup atau anggota pemilik profil sendiri).
 * - Tidak pernah mengirim family_id, user_id, maupun member_role pada payload UPDATE.
 * - Tetap menggunakan `.select('*').single()` agar pelanggaran RLS tidak pernah disembunyikan.
 */
export async function updateFamilyMember(
  id: string,
  params: {
    name: string;
    birthDate?: string;
    relationship: string;
    emergencyContact?: string;
    gender?: string;
    bloodType?: string;
    allergies?: string;
  }
): Promise<FamilyMember> {
  const cleanId = id.trim();
  const cleanName = params.name.trim();
  const cleanRel = params.relationship.trim();

  if (!cleanId) {
    throw new Error('ID anggota keluarga tidak valid.');
  }
  if (!cleanName || !cleanRel) {
    throw new Error('Nama lengkap dan hubungan keluarga wajib diisi.');
  }
  if (params.birthDate && params.birthDate.trim()) {
    const birthCheck = validateBirthDateString(params.birthDate);
    if (!birthCheck.valid) {
      throw new Error(birthCheck.error || 'Format tanggal lahir tidak valid.');
    }
  }
  if (params.emergencyContact && params.emergencyContact.trim().length > 25) {
    throw new Error('Nomor kontak darurat maksimal 25 karakter.');
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    throw new Error('Sesi autentikasi tidak ditemukan. Silakan login kembali.');
  }

  // Validasi keanggotaan & hak akses sebelum UPDATE (pertahanan lapis pertama selain RLS DB)
  const [targetMember, myGroups] = await Promise.all([
    getFamilyMemberDetail(cleanId),
    getMyFamilyGroups(),
  ]);

  if (!targetMember) {
    throw new Error('Data anggota keluarga tidak ditemukan atau Anda tidak memiliki akses.');
  }

  if (!canEditFamilyMember(targetMember, user.id, myGroups)) {
    throw new Error(
      'Anda hanya dapat mengubah profil dan hubungan keluarga milik Anda sendiri. Profil anggota lain hanya dapat diubah oleh pemilik grup.'
    );
  }

  // Payload hanya memuat kolom profil yang diizinkan (family_id, user_id, member_role tidak pernah dikirim)
  const updatePayload: Record<string, string | null> = {
    name: cleanName.slice(0, 100),
    relationship: cleanRel.slice(0, 50),
    updated_at: new Date().toISOString(),
  };

  if (params.birthDate !== undefined) {
    updatePayload.birth_date = params.birthDate.trim() || null;
  }
  if (params.emergencyContact !== undefined) {
    updatePayload.emergency_contact = params.emergencyContact.trim() || null;
  }
  if (params.gender !== undefined) {
    updatePayload.gender = params.gender.trim() || null;
  }
  if (params.bloodType !== undefined) {
    updatePayload.blood_type = params.bloodType.trim() || null;
  }
  if (params.allergies !== undefined) {
    updatePayload.allergies = params.allergies.trim() || null;
  }

  const { data, error } = await supabase
    .from('family_members')
    .update(updatePayload)
    .eq('id', cleanId)
    .select('*')
    .single();

  if (error) {
    console.error(
      `[familyService] Gagal memperbarui anggota keluarga (id: ${cleanId}):`,
      error.code,
      error.message
    );
    throw new Error(
      extractSupabaseErrorMessage(error, 'Gagal memperbarui data anggota keluarga.')
    );
  }

  if (!data) {
    throw new Error('Data anggota keluarga tidak ditemukan.');
  }

  return {
    id: data.id,
    familyId: data.family_id,
    userId: data.user_id,
    memberRole: data.member_role === 'owner' ? 'owner' : 'member',
    name: data.name,
    birthDate: data.birth_date || '',
    relationship: data.relationship,
    emergencyContact: data.emergency_contact || undefined,
    gender: data.gender || undefined,
    bloodType: data.blood_type || undefined,
    allergies: data.allergies || undefined,
  };
}

/**
 * Menghapus anggota keluarga dari Supabase berdasarkan ID
 * Operasi: DELETE menggunakan .delete().eq('id', id)
 */
export async function deleteFamilyMember(id: string): Promise<void> {
  const { error } = await supabase
    .from('family_members')
    .delete()
    .eq('id', id);

  if (error) {
    console.error(`[familyService] Gagal menghapus anggota keluarga (id: ${id}):`, error.message);
    throw new Error(
      extractSupabaseErrorMessage(error, 'Gagal menghapus anggota keluarga.')
    );
  }
}

// =============================================================================
// INTEGRASI AKUN & UNDANGAN GRUP KELUARGA (MIGRATION 14)
// =============================================================================

export type FamilyInvitationDisplayStatus =
  | 'pending'
  | 'accepted'
  | 'expired'
  | 'declined'
  | 'cancelled';

export interface FamilyInvitationItem {
  id: string;
  familyId: string;
  familyName: string;
  familyMemberId: string | null;
  inviterName: string;
  invitedEmail: string;
  inviteCode: string;
  relationship: string;
  status: FamilyInvitationDisplayStatus;
  expiresAt: string | null;
  createdAt: string;
}

export interface FamilyInvitationPreview {
  invitationId: string;
  familyId: string;
  familyName: string;
  inviterName: string;
  invitedEmail: string;
  inviteCode: string;
  relationship: string;
  memberCount: number;
  expiresAt: string | null;
}

const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function resolveInvitationDisplayStatus(
  rawStatus: string,
  createdAt: string,
  expiresAt?: string | null
): FamilyInvitationDisplayStatus {
  if (rawStatus === 'accepted') return 'accepted';
  if (rawStatus === 'declined') return 'declined';
  if (rawStatus === 'cancelled') return 'cancelled';

  const expiryMs = expiresAt
    ? Date.parse(expiresAt)
    : Date.parse(createdAt) + DEFAULT_INVITE_TTL_MS;

  if (Number.isFinite(expiryMs) && expiryMs < Date.now()) {
    return 'expired';
  }
  return 'pending';
}

function isInvitationSchemaMissing(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42883' ||
    code === '42P01' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('function')
  );
}

export async function createFamilyInvitation(params: {
  invitedEmail: string;
  familyMemberId?: string | null;
  relationship?: string;
}): Promise<FamilyInvitationItem> {
  const cleanEmail = params.invitedEmail.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Masukkan alamat email anggota keluarga yang valid.');
  }

  const { data, error } = await supabase.rpc('create_family_invitation', {
    p_invited_email: cleanEmail,
    p_family_member_id: params.familyMemberId || null,
    p_relationship: params.relationship?.trim() || 'Keluarga',
  });

  if (error) {
    if (isInvitationSchemaMissing(error)) {
      throw new Error(
        'Fitur undangan keluarga memerlukan migration supabase/sql/14_family_invitations_and_multi_device_push.sql.'
      );
    }
    throw new Error(error.message || 'Gagal membuat undangan keluarga.');
  }

  const row = data as Record<string, unknown>;
  const createdAt = String(row.created_at || new Date().toISOString());
  const expiresAt =
    typeof row.expires_at === 'string'
      ? row.expires_at
      : new Date(Date.parse(createdAt) + DEFAULT_INVITE_TTL_MS).toISOString();

  return {
    id: String(row.id),
    familyId: String(row.family_id),
    familyName: 'Keluarga CareFam',
    familyMemberId: (row.family_member_id as string | null) ?? null,
    inviterName: 'Anda',
    invitedEmail: String(row.invited_email),
    inviteCode: String(row.invite_code),
    relationship: String(row.relationship || 'Keluarga'),
    status: resolveInvitationDisplayStatus(
      String(row.status || 'pending'),
      createdAt,
      expiresAt
    ),
    expiresAt,
    createdAt,
  };
}

export async function previewFamilyInvitationByCode(
  inviteCode: string
): Promise<FamilyInvitationPreview> {
  const cleanCode = inviteCode.trim().toUpperCase();
  if (!cleanCode) {
    throw new Error('Masukkan kode undangan terlebih dahulu.');
  }

  const { data, error } = await supabase.rpc(
    'preview_family_invitation_by_code',
    { p_invite_code: cleanCode }
  );

  if (error) {
    if (isInvitationSchemaMissing(error)) {
      throw new Error(
        'Pratinjau undangan memerlukan migration 17_family_invitation_preview_and_expiry.sql di Supabase.'
      );
    }
    throw new Error(
      extractSupabaseErrorMessage(
        error,
        'Kode undangan tidak valid atau sudah kedaluwarsa.'
      )
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') {
    throw new Error('Kode undangan tidak ditemukan atau tidak valid.');
  }

  const typed = row as Record<string, unknown>;
  return {
    invitationId: String(typed.invitation_id),
    familyId: String(typed.family_id),
    familyName: String(typed.family_name || 'Grup Keluarga CareFam'),
    inviterName: String(typed.inviter_name || 'Anggota Keluarga'),
    invitedEmail: String(typed.invited_email || ''),
    inviteCode: String(typed.invite_code || cleanCode),
    relationship: String(typed.relationship || 'Keluarga'),
    memberCount: Number(typed.member_count ?? 1),
    expiresAt:
      typeof typed.expires_at === 'string' ? typed.expires_at : null,
  };
}

export async function getPendingIncomingFamilyInvitations(): Promise<
  FamilyInvitationItem[]
> {
  try {
    const { data, error } = await supabase.rpc(
      'get_my_pending_family_invitations'
    );

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data
      .map((row: Record<string, unknown>) => {
        const createdAt = String(row.created_at || new Date().toISOString());
        const expiresAt =
          typeof row.expires_at === 'string' ? row.expires_at : null;
        return {
          id: String(row.id),
          familyId: String(row.family_id),
          familyName: String(row.family_name || 'Keluarga CareFam'),
          familyMemberId: (row.family_member_id as string | null) ?? null,
          inviterName: String(row.inviter_name || 'Kepala Keluarga'),
          invitedEmail: String(row.invited_email || ''),
          inviteCode: String(row.invite_code || ''),
          relationship: String(row.relationship || 'Keluarga'),
          status: resolveInvitationDisplayStatus(
            'pending',
            createdAt,
            expiresAt
          ),
          expiresAt,
          createdAt,
        };
      })
      .filter((item) => item.status === 'pending');
  } catch {
    return [];
  }
}

export async function getOutgoingFamilyInvitations(): Promise<
  FamilyInvitationItem[]
> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return [];

    const primaryRes = await supabase
      .from('family_invitations')
      .select(
        'id, family_id, family_member_id, invited_email, invite_code, relationship, status, expires_at, created_at'
      )
      .eq('invited_by', user.id)
      .in('status', ['pending', 'accepted'])
      .order('created_at', { ascending: false })
      .limit(10);

    let rows: Record<string, unknown>[] | null =
      (primaryRes.data as Record<string, unknown>[] | null) ?? null;

    if (primaryRes.error && primaryRes.error.code === '42703') {
      const fallbackRes = await supabase
        .from('family_invitations')
        .select(
          'id, family_id, family_member_id, invited_email, invite_code, relationship, status, created_at'
        )
        .eq('invited_by', user.id)
        .in('status', ['pending', 'accepted'])
        .order('created_at', { ascending: false })
        .limit(10);
      if (fallbackRes.error || !fallbackRes.data) {
        return [];
      }
      rows = fallbackRes.data as Record<string, unknown>[];
    } else if (primaryRes.error || !rows) {
      return [];
    }

    return rows.map((row: Record<string, unknown>) => {
      const createdAt = String(row.created_at || new Date().toISOString());
      const expiresAt =
        typeof row.expires_at === 'string' ? row.expires_at : null;
      return {
        id: String(row.id),
        familyId: String(row.family_id),
        familyName: 'Keluarga Anda',
        familyMemberId: (row.family_member_id as string | null) ?? null,
        inviterName: 'Anda',
        invitedEmail: String(row.invited_email),
        inviteCode: String(row.invite_code),
        relationship: String(row.relationship || 'Keluarga'),
        status: resolveInvitationDisplayStatus(
          String(row.status || 'pending'),
          createdAt,
          expiresAt
        ),
        expiresAt,
        createdAt,
      };
    });
  } catch {
    return [];
  }
}

export async function respondToFamilyInvitation(params: {
  invitationId?: string;
  inviteCode?: string;
  accept: boolean;
}): Promise<void> {
  const { error } = await supabase.rpc('respond_to_family_invitation', {
    p_invitation_id: params.invitationId || null,
    p_invite_code: params.inviteCode?.trim().toUpperCase() || null,
    p_accept: params.accept,
  });

  if (error) {
    if (isInvitationSchemaMissing(error)) {
      throw new Error(
        'Fitur persetujuan undangan keluarga memerlukan migration 14.'
      );
    }
    throw new Error(error.message || 'Gagal memproses undangan keluarga.');
  }
  if (params.accept) {
    notifyFamilyMembershipChanged();
  }
}

export async function cancelFamilyInvitation(
  invitationId: string
): Promise<void> {
  const { error } = await supabase
    .from('family_invitations')
    .delete()
    .eq('id', invitationId);

  if (error) {
    throw new Error(error.message || 'Gagal membatalkan undangan.');
  }
}

