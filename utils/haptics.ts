// RUBRIK: Modul 5 — Native Device Access: Expo Haptics (Robi)

import { Platform, Vibration } from 'react-native';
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

/**
 * Umpan balik getaran tegas khusus tombol utama Emergency SOS.
 *
 * Catatan teknis Android:
 * Pada expo-haptics Android, impactAsync(Heavy) memakai amplitudo 70/255 (60ms)
 * yang pada banyak motor getar HP Android terlalu halus hingga tidak terasa.
 * Oleh karena itu, selain memanggil API resmi expo-haptics, pada Android juga
 * dijalankan pola Vibration.vibrate() beramplitudo standar perangkat agar efek
 * getar SOS benar-benar terasa jelas saat ditekan.
 */
export async function triggerSosAlertHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } catch {
    // Abaikan jika perangkat tidak mendukung notificationAsync
  }

  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate([0, 220, 100, 220]);
    } else if (Platform.OS === 'ios') {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    }
  } catch {
    // Abaikan jika motor getar tidak tersedia (misal web/emulator)
  }
}

/**
 * Umpan balik getaran konfirmasi saat pengguna menyetujui lanjutan simulasi SOS.
 */
export async function triggerSosConfirmHaptic(): Promise<void> {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {
    // Abaikan kegagalan haptic
  }

  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate(120);
    }
  } catch {
    // Abaikan jika perangkat tidak mendukung getaran
  }
}

/**
 * Umpan balik getaran sukses saat simulasi SOS selesai dicatat.
 */
export async function triggerSosSuccessHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // Abaikan kegagalan haptic
  }

  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate([0, 100, 80, 140]);
    }
  } catch {
    // Abaikan jika perangkat tidak mendukung getaran
  }
}

/**
 * Menghentikan pola getaran aktif secara aman saat modal ditutup atau layar unmount.
 */
export function cancelSosVibration(): void {
  try {
    if (Platform.OS !== 'web') {
      Vibration.cancel();
    }
  } catch {
    // Abaikan jika tidak didukung
  }
}
