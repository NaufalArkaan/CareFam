import { supabase } from '../lib/supabase';

export interface UserAccountProfile {
  id: string;
  email: string;
  fullName: string;
  callsign: string;
  phoneNumber: string | null;
  phoneVerified: boolean;
  avatarUrl: string | null;
  memberCount: number;
  accountStatus: 'Aktif';
}

export interface UpdateUserProfileInput {
  fullName: string;
  phoneNumber?: string | null;
}

export interface LinkedFamilyContact {
  memberId: string;
  linkedUserId: string;
  profilePhoneNumber: string | null;
  profilePhoneVerified: boolean;
}

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string | null;
  error?: string;
}

const profileSubscribers = new Set<() => void>();

export function subscribeUserProfile(listener: () => void): () => void {
  profileSubscribers.add(listener);
  return () => {
    profileSubscribers.delete(listener);
  };
}

function notifyUserProfileSubscribers(): void {
  profileSubscribers.forEach((listener) => {
    try {
      listener();
    } catch {
      // Abaikan error listener individual
    }
  });
}

/**
 * Memvalidasi dan menormalkan nomor telepon seluler Indonesia.
 * Mendukung format awal `08...`, `+628...`, dan `628...`.
 * Hasil normalisasi: `+628xxxxxxxxxx` (10–13 digit nomor lokal).
 */
export function validateAndNormalizeIndonesianPhone(
  rawInput?: string | null
): PhoneValidationResult {
  if (!rawInput || rawInput.trim().length === 0) {
    return { valid: true, normalized: null };
  }

  const stripped = rawInput.trim().replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(stripped)) {
    return {
      valid: false,
      normalized: null,
      error: 'Nomor telepon hanya boleh berisi angka dan awalan +62 atau 08.',
    };
  }

  let localMobileDigits = '';
  if (stripped.startsWith('+62')) {
    localMobileDigits = stripped.slice(3);
  } else if (stripped.startsWith('62')) {
    localMobileDigits = stripped.slice(2);
  } else if (stripped.startsWith('0')) {
    localMobileDigits = stripped.slice(1);
  } else {
    return {
      valid: false,
      normalized: null,
      error: 'Gunakan format nomor Indonesia yang diawali 08 atau +62.',
    };
  }

  if (!localMobileDigits.startsWith('8')) {
    return {
      valid: false,
      normalized: null,
      error: 'Format nomor telepon seluler Indonesia harus diawali 08 atau +628.',
    };
  }

  // Nomor seluler Indonesia umumnya 10–13 digit dalam format 08... (9–12 digit setelah +62)
  if (localMobileDigits.length < 9 || localMobileDigits.length > 12) {
    return {
      valid: false,
      normalized: null,
      error: 'Panjang nomor telepon Indonesia harus antara 10 hingga 13 digit.',
    };
  }

  return {
    valid: true,
    normalized: `+62${localMobileDigits}`,
  };
}

export function formatIndonesianPhoneDisplay(
  phone?: string | null
): string | null {
  if (!phone || !phone.trim()) return null;
  const cleaned = phone.trim().replace(/[\s\-().]/g, '');
  if (cleaned.startsWith('+62') && cleaned.length >= 11) {
    const body = cleaned.slice(3);
    return `+62 ${body.slice(0, 3)}-${body.slice(3, 7)}-${body.slice(7)}`;
  }
  return phone.trim();
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('column') ||
    msg.includes('does not exist')
  );
}

/**
 * Mengambil profil lengkap pengguna dari public.profiles + jumlah anggota keluarga.
 */
export async function getUserAccountProfile(): Promise<UserAccountProfile | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  let profileRow: {
    full_name?: string | null;
    callsign?: string | null;
    phone_number?: string | null;
    phone_verified?: boolean | null;
    avatar_url?: string | null;
  } | null = null;

  const { data: extData, error: extErr } = await supabase
    .from('profiles')
    .select('full_name, callsign, phone_number, phone_verified, avatar_url')
    .eq('id', user.id)
    .maybeSingle();

  if (!extErr) {
    profileRow = extData;
  } else if (isMissingColumnError(extErr)) {
    const { data: baseData } = await supabase
      .from('profiles')
      .select('full_name, callsign, phone_number, avatar_url')
      .eq('id', user.id)
      .maybeSingle();
    profileRow = baseData;
  }

  const { count } = await supabase
    .from('family_members')
    .select('*', { count: 'exact', head: true });

  const metaFullName =
    typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name.trim()
      : '';
  const metaCallsign =
    typeof user.user_metadata?.callsign === 'string'
      ? user.user_metadata.callsign.trim()
      : '';
  const metaPhone =
    typeof user.user_metadata?.phone_number === 'string'
      ? user.user_metadata.phone_number.trim()
      : '';
  const metaAvatar =
    (typeof user.user_metadata?.avatar_url === 'string'
      ? user.user_metadata.avatar_url
      : null) ||
    (typeof user.user_metadata?.picture === 'string'
      ? user.user_metadata.picture
      : null);

  const fallbackName = user.email ? user.email.split('@')[0] : 'Pengguna CareFam';
  const fullName =
    profileRow?.full_name?.trim() || metaFullName || profileRow?.callsign?.trim() || metaCallsign || fallbackName;
  const callsign =
    profileRow?.callsign?.trim() || metaCallsign || fullName.split(/\s+/)[0] || fallbackName;
  const phoneNumber =
    profileRow?.phone_number?.trim() || metaPhone || null;

  return {
    id: user.id,
    email: user.email || '',
    fullName,
    callsign,
    phoneNumber,
    phoneVerified: profileRow?.phone_verified === true,
    avatarUrl: profileRow?.avatar_url || metaAvatar || null,
    memberCount: count ?? 0,
    accountStatus: 'Aktif',
  };
}

/**
 * Memperbarui nama lengkap dan nomor telepon akun pengguna pada public.profiles
 * dan metadata auth agar tetap tersimpan setelah logout & login.
 * - Tidak mengubah mekanisme autentikasi email/password.
 * - Tidak menganggap nomor telepon terverifikasi tanpa verifikasi resmi.
 * - Tidak menimpa nomor kontak darurat anggota keluarga lain.
 */
export async function updateUserAccountProfile(
  input: UpdateUserProfileInput
): Promise<UserAccountProfile> {
  const cleanName = input.fullName.trim();
  if (!cleanName) {
    throw new Error('Nama lengkap tidak boleh kosong.');
  }
  if (cleanName.length > 100) {
    throw new Error('Nama lengkap maksimal 100 karakter.');
  }

  const phoneCheck = validateAndNormalizeIndonesianPhone(input.phoneNumber);
  if (!phoneCheck.valid) {
    throw new Error(phoneCheck.error || 'Format nomor telepon tidak valid.');
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Sesi pengguna tidak ditemukan. Silakan login kembali.');
  }

  const derivedCallsign = cleanName.split(/\s+/)[0].slice(0, 50) || cleanName.slice(0, 50);
  const nowIso = new Date().toISOString();

  // 1. Perbarui baris pada public.profiles (RLS menjamin hanya id = auth.uid())
  const extendedPayload = {
    full_name: cleanName,
    callsign: derivedCallsign,
    phone_number: phoneCheck.normalized,
    phone_verified: false,
    updated_at: nowIso,
  };

  let updateRes = await supabase
    .from('profiles')
    .update(extendedPayload)
    .eq('id', user.id)
    .select('id')
    .maybeSingle();

  if (updateRes.error && isMissingColumnError(updateRes.error)) {
    updateRes = await supabase
      .from('profiles')
      .update({
        full_name: cleanName,
        callsign: derivedCallsign,
        phone_number: phoneCheck.normalized,
        updated_at: nowIso,
      })
      .eq('id', user.id)
      .select('id')
      .maybeSingle();
  }

  if (updateRes.error) {
    throw new Error(
      updateRes.error.message || 'Gagal menyimpan perubahan profil ke server.'
    );
  }

  // Jika baris profil belum ada untuk akun lama, buat baris miliknya sendiri (role 'user')
  if (!updateRes.data) {
    const { error: insertErr } = await supabase.from('profiles').insert({
      id: user.id,
      full_name: cleanName,
      callsign: derivedCallsign,
      phone_number: phoneCheck.normalized,
      role: 'user',
    });
    if (insertErr) {
      throw new Error(
        insertErr.message || 'Gagal membuat data profil akun di database.'
      );
    }
  }

  // 2. Sinkronkan ke user_metadata auth (tidak mengubah email/password)
  const { error: authMetaErr } = await supabase.auth.updateUser({
    data: {
      full_name: cleanName,
      callsign: derivedCallsign,
      phone_number: phoneCheck.normalized,
    },
  });

  if (authMetaErr) {
    // Database profiles sudah tersimpan; laporkan peringatan ringan di console
    console.warn(
      '[profileService] Profil tersimpan di DB, gagal sinkron auth metadata:',
      authMetaErr.message
    );
  }

  const freshProfile = await getUserAccountProfile();
  if (!freshProfile) {
    throw new Error('Gagal memuat ulang profil setelah penyimpanan.');
  }

  notifyUserProfileSubscribers();
  return freshProfile;
}

/**
 * Mengambil nomor telepon profil akun anggota keluarga yang benar-benar terhubung
 * dalam keluarga yang sama (dibatasi melalui RPC SECURITY DEFINER).
 */
export async function getLinkedFamilyMemberContacts(): Promise<
  Record<string, LinkedFamilyContact>
> {
  const result: Record<string, LinkedFamilyContact> = {};
  try {
    const { data, error } = await supabase.rpc(
      'get_linked_family_member_contacts'
    );
    if (error || !Array.isArray(data)) return result;

    for (const row of data as Array<{
      member_id: string;
      linked_user_id: string;
      profile_phone_number: string | null;
      profile_phone_verified: boolean;
    }>) {
      result[row.member_id] = {
        memberId: row.member_id,
        linkedUserId: row.linked_user_id,
        profilePhoneNumber: row.profile_phone_number?.trim() || null,
        profilePhoneVerified: row.profile_phone_verified === true,
      };
    }
  } catch {
    // Abaikan jika RPC migrasi 10 belum diterapkan
  }
  return result;
}
