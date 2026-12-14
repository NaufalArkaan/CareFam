// RUBRIK: Modul 6 — Pemberitahuan Lokal & Terjadwal (Naufal)

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

export const LOCAL_REMINDER_CHANNEL_ID = 'carefam-reminders';

export type ReminderCategory =
  | 'medical_review'
  | 'medication_check'
  | 'family_checkup';

export type ReminderTargetScreen =
  | 'medical-records'
  | 'health-reminder'
  | 'family';

export interface LocalReminderPayload extends Record<string, unknown> {
  type: 'health_reminder';
  screen: ReminderTargetScreen;
  reminderKind: 'instant' | 'scheduled';
  category: ReminderCategory;
}

export interface LocalReminderContentInput {
  title: string;
  body: string;
  category: ReminderCategory;
  screen: ReminderTargetScreen;
}

export type NotificationPermissionState = 'granted' | 'denied' | 'undetermined';

export interface NotificationPermissionCheckResult {
  granted: boolean;
  status: NotificationPermissionState;
  canAskAgain: boolean;
}

let isForegroundHandlerConfigured = false;
let isAndroidChannelConfigured = false;

/**
 * CHECKPOINT 1: Konfigurasi Foreground Notification Handler pada tingkat aplikasi.
 *
 * Dipanggil satu kali di luar komponen React (pada level modul root `app/_layout.tsx`)
 * agar notifikasi lokal maupun push tetap tampil sebagai banner dan suara ketika
 * aplikasi CareFam sedang aktif di foreground.
 *
 * Menggunakan API resmi SDK 58 (`shouldShowBanner` & `shouldShowList`)
 * dan menghindari property `shouldShowAlert` yang sudah deprecated.
 */
export function configureForegroundNotificationHandler(): void {
  if (isForegroundHandlerConfigured || Platform.OS === 'web') {
    return;
  }

  Notifications.setNotificationHandler({
    handleNotification: async (): Promise<Notifications.NotificationBehavior> => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  isForegroundHandlerConfigured = true;
}

/**
 * Menyiapkan Android Notification Channel untuk pengingat lokal CareFam
 * agar banner dan suara tampil konsisten di Android 8+.
 *
 * Catatan: Jangan mengirim `sound: 'default'` tanpa `audioAttributes` pada Android,
 * karena Android sudah memakai suara default secara otomatis bila properti `sound`
 * tidak diisi (mengirim `sound` saja dapat memicu NullPointerException di native Android).
 *
 * Mengembalikan `true` jika channel custom berhasil disiapkan, atau `false` jika
 * fallback ke channel default perangkat.
 */
export async function ensureLocalNotificationChannelAsync(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return false;
  }

  if (isAndroidChannelConfigured) {
    return true;
  }

  try {
    await Notifications.setNotificationChannelAsync(LOCAL_REMINDER_CHANNEL_ID, {
      name: 'Pengingat Kesehatan CareFam',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: '#2563EB',
    });

    isAndroidChannelConfigured = true;
    return true;
  } catch {
    // Jika native channel manager menolak pada runtime tertentu (misal Expo Go),
    // lanjutkan dengan channel default OS agar notifikasi lokal tetap berjalan.
    return false;
  }
}

function normalizePermissionStatus(
  status: Notifications.PermissionStatus,
  granted: boolean
): NotificationPermissionState {
  if (granted || status === 'granted') {
    return 'granted';
  }
  if (status === 'denied') {
    return 'denied';
  }
  return 'undetermined';
}

/**
 * Membaca status izin notifikasi saat ini tanpa memunculkan dialog izin.
 */
export async function getNotificationPermissionStateAsync(): Promise<NotificationPermissionCheckResult> {
  if (Platform.OS === 'web') {
    return {
      granted: false,
      status: 'denied',
      canAskAgain: false,
    };
  }

  const current = await Notifications.getPermissionsAsync();
  const isGranted =
    current.granted ||
    current.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

  return {
    granted: isGranted,
    status: normalizePermissionStatus(current.status, isGranted),
    canAskAgain: current.canAskAgain,
  };
}

/**
 * Memeriksa izin notifikasi dan hanya meminta izin jika belum diberikan
 * serta perangkat masih mengizinkan permintaan ulang (tidak meminta berulang tanpa alasan).
 */
export async function ensureNotificationPermissionAsync(): Promise<NotificationPermissionCheckResult> {
  if (Platform.OS === 'web') {
    return {
      granted: false,
      status: 'denied',
      canAskAgain: false,
    };
  }

  const existing = await getNotificationPermissionStateAsync();
  if (existing.granted) {
    return existing;
  }

  if (!existing.canAskAgain) {
    return existing;
  }

  const requested = await Notifications.requestPermissionsAsync({
    ios: {
      allowAlert: true,
      allowBadge: false,
      allowSound: true,
    },
  });

  const isGranted =
    requested.granted ||
    requested.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

  return {
    granted: isGranted,
    status: normalizePermissionStatus(requested.status, isGranted),
    canAskAgain: requested.canAskAgain,
  };
}

/**
 * CHECKPOINT 2: Memicu notifikasi lokal instan (trigger: null).
 *
 * Berjalan sepenuhnya di perangkat tanpa memerlukan koneksi server push jarak jauh.
 * Payload `data` hanya memuat metadata navigasi aman tanpa informasi pribadi sensitif.
 */
export async function sendInstantLocalNotification(
  input: LocalReminderContentInput
): Promise<string> {
  if (Platform.OS === 'web') {
    throw new Error(
      'Notifikasi lokal expo-notifications hanya didukung pada perangkat Android atau iOS.'
    );
  }

  const isChannelReady = await ensureLocalNotificationChannelAsync();

  const payload: LocalReminderPayload = {
    type: 'health_reminder',
    screen: input.screen,
    reminderKind: 'instant',
    category: input.category,
  };

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: input.title,
      body: input.body,
      sound: true,
      data: payload,
    },
    trigger:
      Platform.OS === 'android' && isChannelReady
        ? { channelId: LOCAL_REMINDER_CHANNEL_ID }
        : null,
  });

  return notificationId;
}

/**
 * CHECKPOINT 2: Menjadwalkan notifikasi lokal tertunda menggunakan TIME_INTERVAL trigger.
 *
 * Mengembalikan string notification ID agar dapat disimpan dan dibatalkan secara spesifik.
 */
export async function scheduleDelayedLocalNotification(
  input: LocalReminderContentInput,
  delaySeconds: number
): Promise<string> {
  if (Platform.OS === 'web') {
    throw new Error(
      'Penjadwalan notifikasi lokal expo-notifications hanya didukung pada perangkat Android atau iOS.'
    );
  }

  if (!Number.isFinite(delaySeconds) || delaySeconds < 1) {
    throw new Error('Durasi tunda notifikasi harus minimal 1 detik.');
  }

  const isChannelReady = await ensureLocalNotificationChannelAsync();

  const payload: LocalReminderPayload = {
    type: 'health_reminder',
    screen: input.screen,
    reminderKind: 'scheduled',
    category: input.category,
  };

  const trigger: Notifications.TimeIntervalTriggerInput = {
    type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
    seconds: Math.round(delaySeconds),
    repeats: false,
    ...(Platform.OS === 'android' && isChannelReady
      ? { channelId: LOCAL_REMINDER_CHANNEL_ID }
      : {}),
  };

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: input.title,
      body: input.body,
      sound: true,
      data: payload,
    },
    trigger,
  });

  return notificationId;
}

/**
 * CHECKPOINT 3: Memeriksa apakah ID notifikasi tertentu masih ada pada antrean terjadwal OS.
 */
export async function isNotificationStillScheduledAsync(
  notificationId: string
): Promise<boolean> {
  if (Platform.OS === 'web' || !notificationId.trim()) {
    return false;
  }

  const allScheduled = await Notifications.getAllScheduledNotificationsAsync();
  return allScheduled.some((item) => item.identifier === notificationId);
}

/**
 * CHECKPOINT 3: Membatalkan SATU notifikasi terjadwal secara spesifik berdasarkan ID.
 *
 * Menggunakan `Notifications.cancelScheduledNotificationAsync(notificationId)`
 * dan TIDAK menggunakan `cancelAllScheduledNotificationsAsync()` agar tidak
 * menghapus notifikasi lain milik pengguna.
 */
export async function cancelLocalNotificationById(
  notificationId: string
): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error(
      'Pembatalan notifikasi lokal hanya didukung pada perangkat Android atau iOS.'
    );
  }

  const trimmedId = notificationId.trim();
  if (!trimmedId) {
    throw new Error('ID notifikasi tidak valid untuk dibatalkan.');
  }

  await Notifications.cancelScheduledNotificationAsync(trimmedId);
}
