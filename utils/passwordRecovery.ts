/**
 * Helper murni untuk validasi dan parsing alur Lupa Sandi / Reset Password Supabase.
 * Tidak mencetak atau menyimpan token sensitif ke log.
 */

export const PASSWORD_RESET_NEUTRAL_MESSAGE =
  "Jika email terdaftar, link reset kata sandi telah dikirim. Periksa kotak masuk atau folder spam Anda.";

export const PASSWORD_RESET_COOLDOWN_SECONDS = 60;

export interface RecoveryUrlParams {
  code: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  tokenHash: string | null;
  type: string | null;
  error: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  isResetPasswordPath: boolean;
  hasRecoveryPayload: boolean;
}

/**
 * Validasi format alamat email dasar sebelum dikirim ke Supabase Auth.
 */
export function isValidEmailAddress(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

/**
 * Validasi kata sandi baru dan konfirmasinya.
 * Mengembalikan pesan error berbahasa Indonesia atau null jika valid.
 */
export function validateNewPasswordInput(
  newPassword: string,
  confirmPassword: string
): string | null {
  if (!newPassword) {
    return "Silakan masukkan kata sandi baru.";
  }
  if (newPassword.length < 6) {
    return "Kata sandi baru minimal 6 karakter.";
  }
  if (newPassword.length > 128) {
    return "Kata sandi maksimal 128 karakter.";
  }
  if (!confirmPassword) {
    return "Silakan masukkan konfirmasi kata sandi baru.";
  }
  if (newPassword !== confirmPassword) {
    return "Konfirmasi kata sandi tidak cocok.";
  }
  return null;
}

function parseParamBlock(rawParams: string): Record<string, string> {
  const result: Record<string, string> = {};
  const cleaned = rawParams.replace(/^[?#]+/, "").trim();
  if (!cleaned) {
    return result;
  }

  for (const pair of cleaned.split("&")) {
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    const rawKey = pair.slice(0, eqIdx);
    const rawValue = pair.slice(eqIdx + 1);
    try {
      const key = decodeURIComponent(rawKey).trim();
      const value = decodeURIComponent(rawValue.replace(/\+/g, " "));
      if (key) {
        result[key] = value;
      }
    } catch {
      // Abaikan pasangan parameter yang rusak agar tidak crash
    }
  }

  return result;
}

/**
 * Mengurai parameter recovery Supabase dari URL Web maupun deep link Android/iOS
 * (mendukung PKCE `?code=...`, implicit `#access_token=...&refresh_token=...&type=recovery`,
 * OTP `token_hash` + `type=recovery`, serta parameter error `otp_expired`/`access_denied`).
 */
export function parseRecoveryParamsFromUrl(
  rawUrl: string | null | undefined
): RecoveryUrlParams {
  const empty: RecoveryUrlParams = {
    code: null,
    accessToken: null,
    refreshToken: null,
    tokenHash: null,
    type: null,
    error: null,
    errorCode: null,
    errorDescription: null,
    isResetPasswordPath: false,
    hasRecoveryPayload: false,
  };

  if (!rawUrl || typeof rawUrl !== "string") {
    return empty;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return empty;
  }

  const hashIndex = trimmed.indexOf("#");
  const beforeHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const hashPart = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : "";

  const queryIndex = beforeHash.indexOf("?");
  const pathPart = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const queryPart = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : "";

  const queryParams = parseParamBlock(queryPart);
  const hashParams = parseParamBlock(hashPart);

  // Gabungkan query & hash; nilai yang eksplisit di hash melengkapi query
  const pick = (key: string): string | null => {
    const fromHash = hashParams[key];
    if (fromHash && fromHash.trim()) return fromHash.trim();
    const fromQuery = queryParams[key];
    if (fromQuery && fromQuery.trim()) return fromQuery.trim();
    return null;
  };

  const code = pick("code");
  const accessToken = pick("access_token");
  const refreshToken = pick("refresh_token");
  const tokenHash = pick("token_hash") ?? pick("token");
  const type = pick("type")?.toLowerCase() ?? null;
  const error = pick("error");
  const errorCode = pick("error_code");
  const errorDescription = pick("error_description");

  const normalizedPath = pathPart.toLowerCase();
  const isResetPasswordPath = /(?:^|\/)reset-password(?:\/|$)/.test(
    normalizedPath
  );

  const hasError = Boolean(error || errorCode);
  const hasImplicitTokens = Boolean(
    accessToken && refreshToken && (!type || type === "recovery")
  );
  const hasTokenHash = Boolean(tokenHash && type === "recovery");
  const hasPkceCode = Boolean(code && (isResetPasswordPath || type === "recovery"));

  const hasRecoveryPayload =
    hasError || hasImplicitTokens || hasTokenHash || hasPkceCode;

  return {
    code,
    accessToken,
    refreshToken,
    tokenHash,
    type,
    error,
    errorCode,
    errorDescription,
    isResetPasswordPath,
    hasRecoveryPayload,
  };
}

/**
 * Menentukan apakah sebuah incoming deep link adalah tautan reset kata sandi CareFam.
 */
export function isIncomingRecoveryDeepLink(
  rawUrl: string | null | undefined
): boolean {
  const parsed = parseRecoveryParamsFromUrl(rawUrl);
  if (parsed.isResetPasswordPath) {
    return true;
  }
  if (parsed.type === "recovery" && parsed.hasRecoveryPayload) {
    return true;
  }
  return false;
}

/**
 * Memetakan error autentikasi recovery/update password ke pesan bahasa Indonesia yang ramah.
 */
export function mapRecoveryErrorToIndonesian(
  errorCode?: string | null,
  errorDescription?: string | null
): string {
  const combined = `${errorCode ?? ""} ${errorDescription ?? ""}`.toLowerCase();

  if (
    combined.includes("otp_expired") ||
    combined.includes("expired") ||
    combined.includes("invalid_grant") ||
    combined.includes("already been used") ||
    combined.includes("pkce") ||
    combined.includes("code verifier")
  ) {
    return "Tautan atur ulang kata sandi sudah kedaluwarsa atau pernah digunakan. Silakan minta tautan reset baru.";
  }

  if (
    combined.includes("access_denied") ||
    combined.includes("invalid") ||
    combined.includes("token")
  ) {
    return "Tautan atur ulang kata sandi tidak valid. Silakan minta tautan reset baru melalui halaman Lupa Sandi.";
  }

  if (
    combined.includes("same_password") ||
    combined.includes("different from the old password") ||
    combined.includes("should be different")
  ) {
    return "Kata sandi baru tidak boleh sama dengan kata sandi sebelumnya.";
  }

  if (combined.includes("weak_password") || combined.includes("password should be at least")) {
    return "Kata sandi terlalu lemah. Gunakan minimal 6 karakter yang lebih kuat.";
  }

  if (
    combined.includes("rate limit") ||
    combined.includes("over_email_send_rate_limit") ||
    combined.includes("too many requests") ||
    combined.includes("429")
  ) {
    return "Terlalu banyak permintaan. Silakan tunggu beberapa saat sebelum mencoba lagi.";
  }

  if (
    combined.includes("network") ||
    combined.includes("failed to fetch") ||
    combined.includes("fetch failed")
  ) {
    return "Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.";
  }

  return "Tidak dapat memproses permintaan reset kata sandi saat ini. Silakan coba lagi.";
}
