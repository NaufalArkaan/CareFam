// RUBRIK: Modul 5 — Native Device Access: Expo Location / GPS (Naufal)

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';

export interface UseCurrentLocationResult {
  location: Location.LocationObject | null;
  permissionStatus: Location.PermissionStatus | null;
  canAskAgain: boolean;
  isLoading: boolean;
  errorMessage: string | null;
  fetchCurrentLocation: () => Promise<void>;
}

/**
 * Mengubah nilai enum Location.PermissionStatus menjadi label ramah pengguna.
 */
export function getPermissionStatusLabel(
  status: Location.PermissionStatus | null
): string {
  if (status === Location.PermissionStatus.GRANTED) {
    return 'Diizinkan (Foreground)';
  }
  if (status === Location.PermissionStatus.DENIED) {
    return 'Ditolak';
  }
  if (status === Location.PermissionStatus.UNDETERMINED) {
    return 'Belum Ditentukan';
  }
  return 'Belum Diminta';
}

/**
 * Memetakan error dari API expo-location menjadi pesan yang mudah dipahami pengguna.
 */
function parseLocationError(error: unknown): string {
  if (error instanceof Error) {
    const lowerMsg = error.message.toLowerCase();

    if (
      lowerMsg.includes('location services') ||
      lowerMsg.includes('unsatisfied device settings') ||
      lowerMsg.includes('provider is unavailable')
    ) {
      return 'Layanan lokasi (GPS) sedang tidak aktif atau tidak tersedia. Pastikan GPS menyala lalu coba lagi.';
    }

    if (lowerMsg.includes('permission') || lowerMsg.includes('denied')) {
      return 'Izin akses lokasi tidak diberikan. Silakan izinkan akses lokasi lalu coba lagi.';
    }

    if (lowerMsg.includes('timeout') || lowerMsg.includes('timed out')) {
      return 'Waktu pengambilan lokasi habis. Pastikan sinyal GPS/internet stabil lalu coba lagi.';
    }

    return `Gagal mengambil lokasi: ${error.message}`;
  }

  return 'Terjadi kesalahan saat mengambil lokasi perangkat. Silakan coba lagi.';
}

/**
 * CHECKPOINT 2: Custom hook logika Expo Location (foreground only, manual trigger).
 *
 * - Tidak mengambil lokasi secara otomatis saat komponen di-mount.
 * - Tidak meminta background permission dan tidak melakukan polling/tracking background.
 * - Koordinat hanya disimpan pada state lokal UI dan tidak dikirim ke server/Supabase.
 */
export function useCurrentLocation(): UseCurrentLocationResult {
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [permissionStatus, setPermissionStatus] =
    useState<Location.PermissionStatus | null>(null);
  const [canAskAgain, setCanAskAgain] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isLoadingRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchCurrentLocation = useCallback(async () => {
    // Mencegah pemanggilan ganda ketika request masih berlangsung
    if (isLoadingRef.current) {
      return;
    }

    isLoadingRef.current = true;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      // 1. Minta foreground permission hanya saat pengguna menekan tombol
      const permissionResponse =
        await Location.requestForegroundPermissionsAsync();

      if (!isMountedRef.current) return;

      setPermissionStatus(permissionResponse.status);
      setCanAskAgain(permissionResponse.canAskAgain);

      // 2. Jika izin ditolak, tampilkan pesan yang jelas dan hentikan proses
      if (permissionResponse.status !== Location.PermissionStatus.GRANTED) {
        const deniedMessage = permissionResponse.canAskAgain
          ? 'Izin lokasi ditolak. Berikan izin lokasi saat aplikasi digunakan untuk melihat koordinat Anda.'
          : 'Izin lokasi ditolak secara permanen. Buka Pengaturan perangkat untuk mengaktifkan izin lokasi CareFam.';
        setErrorMessage(deniedMessage);
        return;
      }

      // 3. Periksa apakah layanan lokasi (GPS) perangkat sedang aktif
      const servicesEnabled = await Location.hasServicesEnabledAsync();

      if (!isMountedRef.current) return;

      if (!servicesEnabled) {
        setErrorMessage(
          'Layanan lokasi (GPS) perangkat sedang mati. Nyalakan GPS perangkat Anda lalu tekan Coba Lagi.'
        );
        return;
      }

      // 4. Ambil posisi terkini satu kali (foreground, non-polling)
      const currentPosition = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      if (!isMountedRef.current) return;

      setLocation(currentPosition);
    } catch (error: unknown) {
      if (!isMountedRef.current) return;
      setErrorMessage(parseLocationError(error));
    } finally {
      isLoadingRef.current = false;
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  return {
    location,
    permissionStatus,
    canAskAgain,
    isLoading,
    errorMessage,
    fetchCurrentLocation,
  };
}
