// RUBRIK: Modul 5 — Native Device Access: Expo Haptics (Robi)

import * as Haptics from 'expo-haptics';

/**
 * Menjalankan umpan balik haptic seleksi halus (untuk pergantian pilihan chip,
 * opsi status, atau profil anggota yang dipantau).
 * Kegagalan haptic ditangani secara aman agar tidak membuat aplikasi crash.
 */
export async function triggerSelectionHaptic(): Promise<void> {
  try {
    await Haptics.selectionAsync();
  } catch {
    // Abaikan kegagalan jika perangkat/platform tidak mendukung haptic
  }
}

/**
 * Menjalankan umpan balik impact ringan (untuk aksi tombol utama non-destruktif).
 */
export async function triggerLightImpact(): Promise<void> {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // Abaikan kegagalan jika perangkat/platform tidak mendukung haptic
  }
}

/**
 * Menjalankan umpan balik impact sedang (untuk konfirmasi pengiriman/pembaruan penting).
 */
export async function triggerMediumImpact(): Promise<void> {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {
    // Abaikan kegagalan jika perangkat/platform tidak mendukung haptic
  }
}

/**
 * Menjalankan umpan balik impact tegas (khusus untuk aksi konteks darurat SOS).
 */
export async function triggerHeavyImpact(): Promise<void> {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
  } catch {
    // Abaikan kegagalan jika perangkat/platform tidak mendukung haptic
  }
}

/**
 * Menjalankan umpan balik notifikasi sukses setelah aksi penting berhasil tersimpan.
 */
export async function triggerSuccessHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // Abaikan kegagalan jika perangkat/platform tidak mendukung haptic
  }
}

/**
 * Menjalankan umpan balik notifikasi peringatan (misal validasi form belum lengkap).
 */
export async function triggerWarningHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  } catch {
    // Abaikan kegagalan jika perangkat/platform tidak mendukung haptic
  }
}

/**
 * Menjalankan umpan balik notifikasi error ketika proses penting gagal.
 */
export async function triggerErrorHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } catch {
    // Abaikan kegagalan jika perangkat/platform tidak mendukung haptic
  }
}
