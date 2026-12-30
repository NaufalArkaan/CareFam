// RUBRIK: Modul 4 — Secure Token Storage & Supabase Auth Flow (Naufal)

import * as Linking from 'expo-linking';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import type { AuthTokenResponsePassword, AuthResponse } from '@supabase/supabase-js';
import type { UserRole } from '../types';
import {
  isValidEmailAddress,
  mapRecoveryErrorToIndonesian,
  parseRecoveryParamsFromUrl,
  PASSWORD_RESET_NEUTRAL_MESSAGE,
} from '../utils/passwordRecovery';

export interface SignUpParams {
  email: string;
  password: string;
  callsign?: string;
}

export interface SignInParams {
  email: string;
  password: string;
}

export interface RecoverySessionResult {
  ok: boolean;
  email?: string | null;
  message?: string;
}

/**
 * Flag pelacak status registrasi aktif.
 * Digunakan untuk mencegah event onAuthStateChange otomatis menganggap user sudah login
 * saat proses pendaftaran akun baru berlangsung.
 */
let registrationInProgress = false;

/**
 * Flag pelacak sesi pemulihan kata sandi aktif.
 * Mencegah Auth Guard mengalihkan pengguna ke Dashboard sebelum kata sandi baru disimpan.
 */
let passwordRecoveryInProgress = false;

/**
 * Menyimpan sementara URL deep link recovery di memori saat aplikasi menerima tautan
 * dari luar (tanpa menyimpannya ke log maupun URL route publik).
 */
let pendingRecoveryUrl: string | null = null;

export function isRegistrationInProgress(): boolean {
  return registrationInProgress;
}

export function setRegistrationInProgress(val: boolean): void {
  registrationInProgress = val;
}

export function isPasswordRecoveryInProgress(): boolean {
  return passwordRecoveryInProgress;
}

export function setPasswordRecoveryInProgress(val: boolean): void {
  passwordRecoveryInProgress = val;
}

export function setPendingRecoveryUrl(url: string | null): void {
  pendingRecoveryUrl = url;
}

export function consumePendingRecoveryUrl(): string | null {
  const value = pendingRecoveryUrl;
  pendingRecoveryUrl = null;
  return value;
}

/**
 * Menghasilkan URL redirect reset kata sandi sesuai platform:
 * - Web: `<origin>/reset-password`
 * - Android/iOS (Preview/Dev/Prod Build): `carefam://reset-password` (dari `app.json` scheme)
 * - Expo Go (dev): `exp://<host>/--/reset-password`
 */
export function getPasswordResetRedirectUrl(): string {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/reset-password`;
    }
    return '/reset-password';
  }

  return Linking.createURL('reset-password');
}

/**
 * Mengirim permintaan email reset kata sandi melalui Supabase Auth.
 * Selalu mengembalikan pesan netral agar tidak membocorkan apakah alamat email terdaftar.
 */
export async function requestPasswordResetEmail(
  email: string
): Promise<{ message: string }> {
  const cleanEmail = email.trim().toLowerCase();

  if (!isValidEmailAddress(cleanEmail)) {
    throw new Error('Format email tidak valid (contoh: nama@email.com).');
  }

  const redirectTo = getPasswordResetRedirectUrl();

  const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo,
  });

  if (error) {
    const errText = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
    const isRateLimit =
      error.status === 429 ||
      errText.includes('rate limit') ||
      errText.includes('over_email_send_rate_limit') ||
      errText.includes('too many requests');
    const isNetwork =
      errText.includes('network') ||
      errText.includes('failed to fetch') ||
      errText.includes('fetch failed');

    if (isRateLimit) {
      throw new Error(
        'Terlalu banyak permintaan reset kata sandi. Silakan tunggu beberapa menit lalu coba lagi.'
      );
    }

    if (isNetwork) {
      throw new Error(
        'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.'
      );
    }

    // Untuk error non-jaringan/non-rate-limit, tetap kembalikan pesan netral
    // agar tidak membocorkan status terdaftar/tidaknya akun.
    return { message: PASSWORD_RESET_NEUTRAL_MESSAGE };
  }

  return { message: PASSWORD_RESET_NEUTRAL_MESSAGE };
}

/**
 * Memverifikasi tautan pemulihan kata sandi dari email Supabase dan membentuk
 * sesi recovery sementara agar `supabase.auth.updateUser({ password })` dapat dijalankan.
 * Mendukung implicit hash (`#access_token=...&refresh_token=...`), PKCE (`?code=...`),
 * dan OTP token hash (`token_hash` + `type=recovery`).
 */
export async function establishPasswordRecoverySessionFromUrl(
  rawUrl: string
): Promise<RecoverySessionResult> {
  const parsed = parseRecoveryParamsFromUrl(rawUrl);

  if (parsed.error || parsed.errorCode) {
    setPasswordRecoveryInProgress(false);
    return {
      ok: false,
      message: mapRecoveryErrorToIndonesian(
        parsed.errorCode ?? parsed.error,
        parsed.errorDescription
      ),
    };
  }

  if (!parsed.hasRecoveryPayload) {
    return {
      ok: false,
      message:
        'Tautan atur ulang kata sandi tidak ditemukan atau tidak valid. Silakan buka tautan langsung dari email terbaru Anda.',
    };
  }

  setPasswordRecoveryInProgress(true);

  try {
    if (parsed.accessToken && parsed.refreshToken) {
      const { data, error } = await supabase.auth.setSession({
        access_token: parsed.accessToken,
        refresh_token: parsed.refreshToken,
      });

      if (error || !data.session) {
        setPasswordRecoveryInProgress(false);
        return {
          ok: false,
          message: mapRecoveryErrorToIndonesian(error?.code, error?.message),
        };
      }

      return {
        ok: true,
        email: data.session.user?.email ?? null,
      };
    }

    if (parsed.tokenHash && parsed.type === 'recovery') {
      const { data, error } = await supabase.auth.verifyOtp({
        token_hash: parsed.tokenHash,
        type: 'recovery',
      });

      if (error || !data.session) {
        setPasswordRecoveryInProgress(false);
        return {
          ok: false,
          message: mapRecoveryErrorToIndonesian(error?.code, error?.message),
        };
      }

      return {
        ok: true,
        email: data.session.user?.email ?? data.user?.email ?? null,
      };
    }

    if (parsed.code) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(
        parsed.code
      );

      if (error || !data.session) {
        setPasswordRecoveryInProgress(false);
        return {
          ok: false,
          message: mapRecoveryErrorToIndonesian(error?.code, error?.message),
        };
      }

      return {
        ok: true,
        email: data.session.user?.email ?? data.user?.email ?? null,
      };
    }

    setPasswordRecoveryInProgress(false);
    return {
      ok: false,
      message:
        'Tautan atur ulang kata sandi tidak valid. Silakan minta tautan reset baru.',
    };
  } catch (err: unknown) {
    setPasswordRecoveryInProgress(false);
    const errMsg = err instanceof Error ? err.message : null;
    return {
      ok: false,
      message: mapRecoveryErrorToIndonesian(null, errMsg),
    };
  }
}

/**
 * Menyimpan kata sandi baru menggunakan sesi recovery aktif Supabase,
 * lalu segera mengakhiri sesi recovery agar pengguna login ulang dengan kata sandi baru.
 */
export async function completePasswordReset(
  newPassword: string
): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) {
    setPasswordRecoveryInProgress(false);
    throw new Error(
      'Sesi atur ulang kata sandi telah berakhir. Silakan minta tautan reset baru.'
    );
  }

  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (error) {
    throw new Error(mapRecoveryErrorToIndonesian(error.code, error.message));
  }

  setPendingRecoveryUrl(null);
  setPasswordRecoveryInProgress(false);
  await signOutUser();
}

/**
 * Membatalkan sesi recovery aktif jika pengguna memilih kembali ke halaman login
 * tanpa menyelesaikan perubahan kata sandi.
 */
export async function cancelPasswordRecoverySession(): Promise<void> {
  setPendingRecoveryUrl(null);
  setPasswordRecoveryInProgress(false);
  await signOutUser();
}

/**
 * CHECKPOINT 3: Sign Up Handler
 *
 * Mendaftarkan akun pengguna baru ke Supabase Auth:
 * - Melakukan sanitasi (trim) pada input email dan callsign.
 * - Menyematkan callsign sebagai user_metadata melalui options.data.callsign.
 * - Mengembalikan data respons Supabase tanpa membiarkan pengguna otomatis masuk
 *   ke sesi login aktif jika auto-confirm Supabase aktif.
 * - Tidak menyimpan password secara manual.
 * - Menjamin sesi lokal langsung dibersihkan agar pengguna diarahkan kembali ke Login.
 *
 * @param params Object berisi email, password, dan callsign opsional
 * @returns Promise<AuthResponse['data']>
 */
export async function signUpUser({
  email,
  password,
  callsign,
}: SignUpParams): Promise<AuthResponse['data']> {
  const cleanEmail = email.trim();
  const cleanCallsign = callsign ? callsign.trim() : '';

  setRegistrationInProgress(true);

  try {
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          callsign: cleanCallsign || undefined,
        },
      },
    });

    if (error) {
      throw error;
    }

    // Jika Supabase otomatis membuat sesi aktif (misal auto-confirm aktif),
    // hapus sesi lokal tersebut agar pengguna tidak dianggap langsung login.
    if (data.session) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch (signOutErr) {
        console.warn('[authService] Error local signOut post-registration:', signOutErr);
      }
    }

    return data;
  } finally {
    // Beri jeda singkat sebelum mematikan flag agar subscriber onAuthStateChange
    // selesai mengabaikan event SIGNED_IN dari proses pendaftaran ini.
    setTimeout(() => {
      setRegistrationInProgress(false);
    }, 200);
  }
}

/**
 * CHECKPOINT 4: Sign In Handler
 *
 * Mengotentikasi pengguna menggunakan email dan password:
 * - Melakukan sanitasi (trim) pada input email.
 * - Menggunakan method resmi supabase.auth.signInWithPassword().
 * - Sesi dan token ditangani secara otomatis oleh Supabase dan SecureStore adapter.
 *
 * @param params Object berisi email dan password
 * @returns Promise<AuthTokenResponsePassword['data']>
 */
export async function signInUser({
  email,
  password,
}: SignInParams): Promise<AuthTokenResponsePassword['data']> {
  const cleanEmail = email.trim();

  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error) {
    throw error;
  }

  return data;
}

/**
 * Mengambil peran otoritatif pengguna dari tabel `public.profiles` (terlindungi trigger & RLS).
 * Tidak menggunakan `user_metadata.role` atau hardcode email agar role tidak dapat dipalsukan dari client.
 */
export async function fetchUserRoleFromProfile(
  userId: string
): Promise<UserRole> {
  if (!userId.trim()) {
    return 'user';
  }

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) {
      return 'user';
    }

    return data.role === 'admin' ? 'admin' : 'user';
  } catch {
    return 'user';
  }
}

/**
 * CHECKPOINT 5: Sign Out Handler
 *
 * Mengakhiri sesi aktif pengguna di Supabase:
 * - Menggunakan method resmi supabase.auth.signOut().
 * - Dilengkapi fallback ke scope: 'local' jika terjadi kendala jaringan/token kedaluwarsa,
 *   sehingga token lokal di SecureStore dijamin selalu terhapus.
 * - Memastikan event SIGNED_OUT disiarkan ke AuthContext.
 */
export async function signOutUser(): Promise<void> {
  try {
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.warn('[authService] Supabase global signOut error, falling back to local signOut:', error.message);
      await supabase.auth.signOut({ scope: 'local' });
    }
  } catch (err) {
    console.warn('[authService] Unexpected error during signOut, fallback to local signOut:', err);
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Abaikan error fallback
    }
  }
}
