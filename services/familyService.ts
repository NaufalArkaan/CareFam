import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { FamilyMember } from '../types';

const MONITORED_MEMBER_STORAGE_PREFIX = 'carefam_monitored_member_v1_';
const MONITORED_NONE_SENTINEL = '__NONE__';

const monitoredMemberListeners = new Set<() => void>();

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
  name: string;
  birth_date: string;
  gender: string | null;
  relationship: string;
  blood_type: string | null;
  emergency_contact: string | null;
  allergies: string | null;
  created_at: string;
  updated_at: string;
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
      .order('birth_date', { ascending: true });

    if (error) {
      console.warn('[familyService] Gagal memuat anggota keluarga:', error.message);
      return [];
    }

    if (!data || data.length === 0) {
      return [];
    }

    return data.map((item: DbFamilyMember) => ({
      id: item.id,
      familyId: item.family_id,
      userId: item.user_id,
      name: item.name,
      birthDate: item.birth_date,
      relationship: item.relationship,
      emergencyContact: item.emergency_contact || undefined,
      gender: item.gender || undefined,
      bloodType: item.blood_type || undefined,
      allergies: item.allergies || undefined,
    }));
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
      name: data.name,
      birthDate: data.birth_date,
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
 * Menyimpan anggota keluarga baru ke database Supabase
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
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Sesi autentikasi tidak ditemukan. Silakan login kembali.');
  }

  // 1. Cari atau dapatkan family_id milik pengguna
  let { data: family } = await supabase
    .from('families')
    .select('id')
    .eq('created_by', user.id)
    .maybeSingle();

  // 2. Jika belum punya unit keluarga, buatkan otomatis
  if (!family) {
    const defaultFamilyName = `Keluarga ${params.name.split(' ')[0] || 'Saya'}`;
    const { data: newFamily, error: famError } = await supabase
      .from('families')
      .insert({
        family_name: defaultFamilyName,
        created_by: user.id,
      })
      .select('id')
      .single();

    if (famError) throw famError;
    family = newFamily;
  }

  // 3. Masukkan data anggota keluarga
  const { data: newMember, error } = await supabase
    .from('family_members')
    .insert({
      family_id: family.id,
      name: params.name.trim(),
      birth_date: params.birthDate.trim(),
      relationship: params.relationship.trim(),
      emergency_contact: params.emergencyContact?.trim() || null,
      gender: params.gender || null,
      blood_type: params.bloodType || null,
      allergies: params.allergies?.trim() || null,
    })
    .select('*')
    .single();

  if (error) {
    throw error;
  }

  return {
    id: newMember.id,
    name: newMember.name,
    birthDate: newMember.birth_date,
    relationship: newMember.relationship,
    emergencyContact: newMember.emergency_contact || undefined,
    gender: newMember.gender || undefined,
    bloodType: newMember.blood_type || undefined,
    allergies: newMember.allergies || undefined,
  };
}

/**
 * Memperbarui data anggota keluarga di Supabase berdasarkan ID
 * Operasi: UPDATE menggunakan .update().eq('id', id)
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
  const updatePayload: Record<string, any> = {
    name: params.name.trim(),
    relationship: params.relationship.trim(),
    updated_at: new Date().toISOString(),
  };

  if (params.birthDate !== undefined) {
    updatePayload.birth_date = params.birthDate.trim();
  }
  if (params.emergencyContact !== undefined) {
    updatePayload.emergency_contact = params.emergencyContact?.trim() || null;
  }
  if (params.gender !== undefined) {
    updatePayload.gender = params.gender || null;
  }
  if (params.bloodType !== undefined) {
    updatePayload.blood_type = params.bloodType || null;
  }
  if (params.allergies !== undefined) {
    updatePayload.allergies = params.allergies?.trim() || null;
  }

  const { data, error } = await supabase
    .from('family_members')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .single();

  if (error) {
    console.error(`[familyService] Gagal memperbarui anggota keluarga (id: ${id}):`, error.message);
    throw error;
  }

  if (!data) {
    throw new Error('Data anggota keluarga tidak ditemukan.');
  }

  return {
    id: data.id,
    name: data.name,
    birthDate: data.birth_date,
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
    throw error;
  }
}

// =============================================================================
// INTEGRASI AKUN & UNDANGAN GRUP KELUARGA (MIGRATION 14)
// =============================================================================

export interface FamilyInvitationItem {
  id: string;
  familyId: string;
  familyName: string;
  familyMemberId: string | null;
  inviterName: string;
  invitedEmail: string;
  inviteCode: string;
  relationship: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  createdAt: string;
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
  return {
    id: String(row.id),
    familyId: String(row.family_id),
    familyName: 'Keluarga CareFam',
    familyMemberId: (row.family_member_id as string | null) ?? null,
    inviterName: 'Anda',
    invitedEmail: String(row.invited_email),
    inviteCode: String(row.invite_code),
    relationship: String(row.relationship || 'Keluarga'),
    status: (row.status as FamilyInvitationItem['status']) || 'pending',
    createdAt: String(row.created_at),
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

    return data.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      familyId: String(row.family_id),
      familyName: String(row.family_name || 'Keluarga CareFam'),
      familyMemberId: (row.family_member_id as string | null) ?? null,
      inviterName: String(row.inviter_name || 'Kepala Keluarga'),
      invitedEmail: String(row.invited_email || ''),
      inviteCode: String(row.invite_code || ''),
      relationship: String(row.relationship || 'Keluarga'),
      status: 'pending',
      createdAt: String(row.created_at || new Date().toISOString()),
    }));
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

    const { data, error } = await supabase
      .from('family_invitations')
      .select('id, family_id, family_member_id, invited_email, invite_code, relationship, status, created_at')
      .eq('invited_by', user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });

    if (error || !data) {
      return [];
    }

    return data.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      familyId: String(row.family_id),
      familyName: 'Keluarga Anda',
      familyMemberId: (row.family_member_id as string | null) ?? null,
      inviterName: 'Anda',
      invitedEmail: String(row.invited_email),
      inviteCode: String(row.invite_code),
      relationship: String(row.relationship || 'Keluarga'),
      status: (row.status as FamilyInvitationItem['status']) || 'pending',
      createdAt: String(row.created_at),
    }));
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

