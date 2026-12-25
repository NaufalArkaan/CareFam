// RUBRIK: Modul 6 — Pendaftaran Token Push & Pengujian Push Jarak Jauh (Robi)

import { isRunningInExpoGo } from 'expo';
import * as Clipboard from 'expo-clipboard';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import appConfigJson from '../app.json';
import { supabase } from '../lib/supabase';

import {
  AllowedNotificationRoute,
  resolveNotificationPayload,
} from './notificationRoutingService';

export type { AllowedNotificationRoute } from './notificationRoutingService';

export const PUSH_NOTIFICATION_CHANNEL_ID = 'carefam-push-alerts';
export const PUSH_NOTIFICATION_CHANNEL_NAME = 'Pemberitahuan Push CareFam';

export type SupportedPushPlatform = 'android' | 'ios' | 'web' | 'other';
export type PushRuntimeEnvironment =
  | 'expo_go'
  | 'development_build'
  | 'production_build'
  | 'web';

export type PushPermissionStatus = 'granted' | 'denied' | 'undetermined';
export type PushRegistrationStatus =
  | 'registered'
  | 'unsupported_device'
  | 'unsupported_runtime'
  | 'permission_denied'
  | 'missing_project_id'
  | 'error';

export type ProjectIdSource =
  | 'easConfig.projectId'
  | 'expoConfig.extra.eas.projectId'
  | 'manifest2.extra.eas.projectId'
  | 'manifest2.extra.expoClient.extra.eas.projectId'
  | 'app.json'
  | null;

export type NotificationArrivalSource =
  | 'foreground'
  | 'background_tap'
  | 'cold_start';

export interface PushRuntimeInfo {
  environment: PushRuntimeEnvironment;
  label: string;
  supportsRemotePush: boolean;
  note: string;
}

export interface PushDeviceValidationResult {
  isSupported: boolean;
  isPhysicalDevice: boolean;
  platform: SupportedPushPlatform;
  deviceName: string;
  osVersion: string | null;
  transportLabel: string;
  message: string;
}

export interface AndroidChannelSetupResult {
  configured: boolean;
  verifiedByRuntime: boolean;
  disabledInOs: boolean;
  skipped: boolean;
  channelId: string | null;
  channelName: string | null;
  errorDetail: string | null;
}

export interface ProjectIdResolutionResult {
  isConfigured: boolean;
  loadedFromConstants: boolean;
  projectId: string | null;
  source: ProjectIdSource;
  message: string;
}

export interface PushPermissionSnapshot {
  granted: boolean;
  status: PushPermissionStatus;
  canAskAgain: boolean;
}

export interface WebNotificationCapability {
  isWeb: boolean;
  supported: boolean;
  permission: PushPermissionStatus;
  message: string;
}

export interface PushRegistrationOptions {
  forceRefresh?: boolean;
}

export interface PushRegistrationResult {
  status: PushRegistrationStatus;
  token: string | null;
  maskedToken: string | null;
  projectId: string | null;
  projectIdSource: ProjectIdSource;
  runtime: PushRuntimeInfo;
  device: PushDeviceValidationResult;
  channel: AndroidChannelSetupResult | null;
  permissionStatus: PushPermissionStatus;
  canAskAgain: boolean;
  fromCache: boolean;
  registeredAt: string | null;
  message: string;
}

export interface TestNotificationResult {
  ok: boolean;
  notificationId: string | null;
  permissionStatus: PushPermissionStatus;
  channel: AndroidChannelSetupResult | null;
  message: string;
}

export interface ReceivedNotificationSummary {
  identifier: string;
  title: string;
  body: string;
  source: NotificationArrivalSource;
  targetRoute: AllowedNotificationRoute | null;
  receivedAt: string;
}

let cachedRegistration: {
  token: string;
  projectId: string;
  registeredAt: string;
} | null = null;
let inFlightRegistrationPromise: Promise<PushRegistrationResult> | null = null;

let lastNotificationSummary: ReceivedNotificationSummary | null = null;
const notificationSummarySubscribers = new Set<
  (summary: ReceivedNotificationSummary | null) => void
>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getNormalizedPlatform(): SupportedPushPlatform {
  if (Platform.OS === 'android') return 'android';
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'web') return 'web';
  return 'other';
}

function getTransportLabel(platform: SupportedPushPlatform): string {
  if (platform === 'android') return 'FCM';
  if (platform === 'ios') return 'APNs';
  if (platform === 'web') return 'Web API';
  return 'Lainnya';
}

function resolveReadableDeviceName(platform: SupportedPushPlatform): string {
  const brand = Device.brand?.trim();
  const model = Device.modelName?.trim() || Device.deviceName?.trim();

  if (brand && model) {
    return model.toLowerCase().startsWith(brand.toLowerCase())
      ? model
      : `${brand} ${model}`;
  }
  if (model) return model;
  if (platform === 'web') return 'Browser Web';
  if (platform === 'android') return 'Android';
  if (platform === 'ios') return 'iOS';
  return 'Perangkat';
}

/**
 * Deteksi lingkungan runtime resmi SDK 58:
 * Expo Go (`isRunningInExpoGo()`), Development Build, Production Build, atau Web.
 */
export function detectPushRuntimeEnvironment(): PushRuntimeInfo {
  if (Platform.OS === 'web') {
    return {
      environment: 'web',
      label: 'Web',
      supportsRemotePush: false,
      note: 'Web menggunakan Web Notification API browser; Expo Push Token tersedia di Android/iOS fisik.',
    };
  }

  if (isRunningInExpoGo()) {
    const isAndroid = Platform.OS === 'android';
    return {
      environment: 'expo_go',
      label: 'Expo Go',
      supportsRemotePush: !isAndroid,
      note: isAndroid
        ? 'Expo Go Android (SDK 53+) tidak mendukung push FCM. Gunakan Development Build.'
        : 'Gunakan Development Build iOS untuk pengujian APNs penuh.',
    };
  }

  const isProduction =
    Constants.executionEnvironment === ExecutionEnvironment.Standalone &&
    !__DEV__;

  if (isProduction) {
    return {
      environment: 'production_build',
      label: 'Production Build',
      supportsRemotePush: true,
      note: 'Siap untuk pendaftaran token dan push jarak jauh.',
    };
  }

  return {
    environment: 'development_build',
    label: 'Development Build',
    supportsRemotePush: true,
    note: 'Siap untuk pendaftaran token dan pengujian FCM/APNs.',
  };
}

/**
 * Validasi perangkat fisik (`Device.isDevice`), dengan pengecekan Web lebih dahulu.
 */
export function validatePushDevice(): PushDeviceValidationResult {
  const platform = getNormalizedPlatform();
  const deviceName = resolveReadableDeviceName(platform);
  const osVersion = Device.osVersion ?? null;
  const transportLabel = getTransportLabel(platform);

  if (platform === 'web') {
    return {
      isSupported: false,
      isPhysicalDevice: false,
      platform,
      deviceName,
      osVersion,
      transportLabel,
      message: 'Expo Push Token hanya tersedia pada perangkat fisik Android atau iOS.',
    };
  }

  if (platform !== 'android' && platform !== 'ios') {
    return {
      isSupported: false,
      isPhysicalDevice: false,
      platform,
      deviceName,
      osVersion,
      transportLabel,
      message: 'Platform ini tidak mendukung pendaftaran push token.',
    };
  }

  if (!Device.isDevice) {
    return {
      isSupported: false,
      isPhysicalDevice: false,
      platform,
      deviceName,
      osVersion,
      transportLabel,
      message: 'Gunakan perangkat fisik Android/iOS karena emulator tidak mendukung push token.',
    };
  }

  return {
    isSupported: true,
    isPhysicalDevice: true,
    platform,
    deviceName,
    osVersion,
    transportLabel,
    message: `Perangkat fisik siap (${deviceName}).`,
  };
}

export function maskExpoPushToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';

  const bracketStart = trimmed.indexOf('[');
  const bracketEnd = trimmed.lastIndexOf(']');

  if (bracketStart !== -1 && bracketEnd > bracketStart + 8) {
    const prefix = trimmed.slice(0, bracketStart + 1);
    const body = trimmed.slice(bracketStart + 1, bracketEnd);
    return `${prefix}${body.slice(0, 4)}••••••••${body.slice(-4)}]`;
  }

  if (trimmed.length <= 10) return '••••••••••';
  return `${trimmed.slice(0, 5)}••••••••${trimmed.slice(-4)}`;
}

async function verifyAndroidChannelRuntimeAsync(): Promise<Notifications.NotificationChannel | null> {
  const direct = await Notifications.getNotificationChannelAsync(
    PUSH_NOTIFICATION_CHANNEL_ID
  );
  if (direct && direct.id === PUSH_NOTIFICATION_CHANNEL_ID) {
    return direct;
  }

  const allChannels = await Notifications.getNotificationChannelsAsync();
  return (
    allChannels.find((ch) => ch.id === PUSH_NOTIFICATION_CHANNEL_ID) ?? null
  );
}

/**
 * Mengonfigurasi dan MEMVERIFIKASI Android Notification Channel melalui API runtime
 * (`setNotificationChannelAsync` diikuti `getNotificationChannelAsync` / `getNotificationChannelsAsync`).
 * Hanya berjalan pada `Platform.OS === 'android'`.
 */
export async function ensureAndroidPushChannelAsync(
  forceRecreate = false
): Promise<AndroidChannelSetupResult> {
  if (Platform.OS !== 'android') {
    return {
      configured: false,
      verifiedByRuntime: false,
      disabledInOs: false,
      skipped: true,
      channelId: null,
      channelName: null,
      errorDetail: null,
    };
  }

  // 1. Cek apakah channel sudah aktif di runtime OS
  if (!forceRecreate) {
    try {
      const existing = await verifyAndroidChannelRuntimeAsync();
      if (existing) {
        const disabledInOs =
          existing.importance === Notifications.AndroidImportance.NONE;
        return {
          configured: !disabledInOs,
          verifiedByRuntime: true,
          disabledInOs,
          skipped: false,
          channelId: existing.id,
          channelName: existing.name ?? PUSH_NOTIFICATION_CHANNEL_NAME,
          errorDetail: disabledInOs
            ? 'Channel dinonaktifkan di Pengaturan Android.'
            : null,
        };
      }
    } catch {
      // Lanjut mencoba membuat channel
    }
  }

  // 2. Buat channel dengan konfigurasi resmi SDK 58 (tanpa sound: 'default' mentah)
  let lastError = '';
  try {
    await Notifications.setNotificationChannelAsync(
      PUSH_NOTIFICATION_CHANNEL_ID,
      {
        name: PUSH_NOTIFICATION_CHANNEL_NAME,
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#3B82F6',
      }
    );
  } catch (primaryError: unknown) {
    lastError =
      primaryError instanceof Error ? primaryError.message.trim() : '';
    // Fallback minimal jika properti opsional ditolak oleh runtime Android tertentu
    try {
      await Notifications.setNotificationChannelAsync(
        PUSH_NOTIFICATION_CHANNEL_ID,
        {
          name: PUSH_NOTIFICATION_CHANNEL_NAME,
          importance: Notifications.AndroidImportance.HIGH,
        }
      );
      lastError = '';
    } catch (fallbackError: unknown) {
      lastError =
        fallbackError instanceof Error && fallbackError.message.trim().length > 0
          ? fallbackError.message.trim()
          : lastError || 'Gagal membuat channel notifikasi Android.';
    }
  }

  // 3. Verifikasi nyata lewat API runtime Android (tidak mengasumsikan berhasil)
  try {
    const verified = await verifyAndroidChannelRuntimeAsync();
    if (verified) {
      const disabledInOs =
        verified.importance === Notifications.AndroidImportance.NONE;
      return {
        configured: !disabledInOs,
        verifiedByRuntime: true,
        disabledInOs,
        skipped: false,
        channelId: verified.id,
        channelName: verified.name ?? PUSH_NOTIFICATION_CHANNEL_NAME,
        errorDetail: disabledInOs
          ? 'Channel dinonaktifkan di Pengaturan Android.'
          : null,
      };
    }

    return {
      configured: false,
      verifiedByRuntime: false,
      disabledInOs: false,
      skipped: false,
      channelId: PUSH_NOTIFICATION_CHANNEL_ID,
      channelName: PUSH_NOTIFICATION_CHANNEL_NAME,
      errorDetail:
        lastError || 'Channel tidak ditemukan saat diverifikasi oleh sistem Android.',
    };
  } catch (verifyError: unknown) {
    const verifyDetail =
      verifyError instanceof Error && verifyError.message.trim().length > 0
        ? verifyError.message.trim()
        : lastError || 'Verifikasi channel Android gagal.';
    return {
      configured: false,
      verifiedByRuntime: false,
      disabledInOs: false,
      skipped: false,
      channelId: PUSH_NOTIFICATION_CHANNEL_ID,
      channelName: PUSH_NOTIFICATION_CHANNEL_NAME,
      errorDetail: verifyDetail,
    };
  }
}

function readNestedProjectId(source: unknown): string | null {
  if (!isRecord(source)) return null;
  const eas: unknown = source.eas;
  if (!isRecord(eas)) return null;
  const projectId: unknown = eas.projectId;
  if (typeof projectId !== 'string') return null;
  const trimmed = projectId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidProjectId(value: string | null): value is string {
  if (!value) return false;
  const lower = value.toLowerCase();
  if (
    lower.includes('your-project-id') ||
    lower.includes('replace-me') ||
    lower === 'undefined' ||
    lower === 'null'
  ) {
    return false;
  }
  return value.length >= 8;
}

/**
 * Membaca EAS `projectId` aktual melalui `expo-constants`
 * (easConfig, expoConfig, manifest2), dengan fallback ke `app.json`.
 */
export function resolveExpoProjectId(): ProjectIdResolutionResult {
  const fromEasConfig = Constants.easConfig?.projectId?.trim() ?? null;
  if (isValidProjectId(fromEasConfig)) {
    return {
      isConfigured: true,
      loadedFromConstants: true,
      projectId: fromEasConfig,
      source: 'easConfig.projectId',
      message: 'EAS projectId terbaca dari expo-constants.',
    };
  }

  const fromExpoConfig = readNestedProjectId(Constants.expoConfig?.extra);
  if (isValidProjectId(fromExpoConfig)) {
    return {
      isConfigured: true,
      loadedFromConstants: true,
      projectId: fromExpoConfig,
      source: 'expoConfig.extra.eas.projectId',
      message: 'EAS projectId terbaca dari expo-constants.',
    };
  }

  const manifest2Extra: unknown = Constants.manifest2?.extra;
  const fromManifest2 = readNestedProjectId(manifest2Extra);
  if (isValidProjectId(fromManifest2)) {
    return {
      isConfigured: true,
      loadedFromConstants: true,
      projectId: fromManifest2,
      source: 'manifest2.extra.eas.projectId',
      message: 'EAS projectId terbaca dari expo-constants.',
    };
  }

  if (isRecord(manifest2Extra) && isRecord(manifest2Extra.expoClient)) {
    const fromManifest2Client = readNestedProjectId(
      manifest2Extra.expoClient.extra
    );
    if (isValidProjectId(fromManifest2Client)) {
      return {
        isConfigured: true,
        loadedFromConstants: true,
        projectId: fromManifest2Client,
        source: 'manifest2.extra.expoClient.extra.eas.projectId',
        message: 'EAS projectId terbaca dari expo-constants.',
      };
    }
  }

  const appJsonExpo: unknown = isRecord(appConfigJson)
    ? appConfigJson.expo
    : null;
  const fromAppJson = isRecord(appJsonExpo)
    ? readNestedProjectId(appJsonExpo.extra)
    : null;

  if (isValidProjectId(fromAppJson)) {
    return {
      isConfigured: true,
      loadedFromConstants: false,
      projectId: fromAppJson,
      source: 'app.json',
      message: 'EAS projectId terbaca dari app.json.',
    };
  }

  return {
    isConfigured: false,
    loadedFromConstants: false,
    projectId: null,
    source: null,
    message: 'EAS projectId tidak ditemukan pada konfigurasi Expo.',
  };
}

export function getWebNotificationCapability(): WebNotificationCapability {
  if (Platform.OS !== 'web') {
    return {
      isWeb: false,
      supported: false,
      permission: 'undetermined',
      message: '',
    };
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      isWeb: true,
      supported: false,
      permission: 'denied',
      message: 'Browser ini tidak mendukung Web Notification API.',
    };
  }

  const perm = window.Notification.permission;
  if (perm === 'granted') {
    return {
      isWeb: true,
      supported: true,
      permission: 'granted',
      message: 'Notifikasi browser diizinkan.',
    };
  }
  if (perm === 'denied') {
    return {
      isWeb: true,
      supported: true,
      permission: 'denied',
      message: 'Izin notifikasi ditolak di pengaturan browser.',
    };
  }
  return {
    isWeb: true,
    supported: true,
    permission: 'undetermined',
    message: 'Web Notification API siap diaktifkan.',
  };
}

function normalizePushPermission(
  response: Notifications.NotificationPermissionsStatus
): PushPermissionSnapshot {
  const isProvisionalIos =
    response.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
  const granted = response.granted || isProvisionalIos;

  let status: PushPermissionStatus = 'undetermined';
  if (granted || response.status === 'granted') {
    status = 'granted';
  } else if (response.status === 'denied') {
    status = 'denied';
  }

  return {
    granted,
    status,
    canAskAgain: response.canAskAgain,
  };
}

export async function getPushPermissionSnapshotAsync(): Promise<PushPermissionSnapshot> {
  if (Platform.OS === 'web') {
    const webCap = getWebNotificationCapability();
    return {
      granted: webCap.permission === 'granted',
      status: webCap.permission,
      canAskAgain: webCap.supported && webCap.permission !== 'denied',
    };
  }

  try {
    const current = await Notifications.getPermissionsAsync();
    return normalizePushPermission(current);
  } catch {
    return {
      granted: false,
      status: 'undetermined',
      canAskAgain: true,
    };
  }
}

function formatConcisePushError(error: unknown): string {
  const raw =
    error instanceof Error && error.message.trim().length > 0
      ? error.message.trim()
      : 'Gagal mengambil Expo Push Token.';
  const lower = raw.toLowerCase();

  if (
    lower.includes('expo go') ||
    lower.includes('removed from expo go') ||
    lower.includes('sdk 53')
  ) {
    return 'Expo Go Android (SDK 53+) tidak mendukung remote push FCM. Gunakan Development Build Android.';
  }

  if (
    lower.includes('firebaseapp') ||
    lower.includes('fcm') ||
    lower.includes('google-services') ||
    lower.includes('sender_id') ||
    lower.includes('fis_auth_error')
  ) {
    return 'Konfigurasi Firebase FCM belum aktif pada build ini. Pasang google-services.json dan FCM V1 key di EAS.';
  }

  if (lower.includes('aps-environment') || lower.includes('apns')) {
    return 'Kredensial APNs iOS belum dikonfigurasi. Atur Apple Push Key (.p8) pada EAS Credentials.';
  }

  if (
    lower.includes('network request failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('timeout') ||
    lower.includes('offline') ||
    lower.includes('unable to resolve host')
  ) {
    return 'Koneksi internet terganggu saat menghubungi Expo Push Service. Periksa jaringan lalu coba lagi.';
  }

  if (lower.includes('projectid') || lower.includes('project id')) {
    return 'EAS projectId belum terbaca di runtime. Restart Metro dengan npx expo start -c.';
  }

  return `${raw}`;
}

async function executePushRegistrationAsync(
  forceRefresh: boolean
): Promise<PushRegistrationResult> {
  const runtime = detectPushRuntimeEnvironment();
  const device = validatePushDevice();

  // Mode Web: aktifkan izin Web Notification API tanpa crash
  if (Platform.OS === 'web') {
    const webCap = getWebNotificationCapability();
    if (!webCap.supported) {
      return {
        status: 'unsupported_device',
        token: null,
        maskedToken: null,
        projectId: null,
        projectIdSource: null,
        runtime,
        device,
        channel: null,
        permissionStatus: 'denied',
        canAskAgain: false,
        fromCache: false,
        registeredAt: null,
        message: 'Browser tidak mendukung Web Notification API. Expo Push Token tersedia pada perangkat fisik Android/iOS.',
      };
    }

    try {
      const perm = await window.Notification.requestPermission();
      const normalized: PushPermissionStatus =
        perm === 'granted' ? 'granted' : perm === 'denied' ? 'denied' : 'undetermined';
      return {
        status: normalized === 'granted' ? 'unsupported_runtime' : 'permission_denied',
        token: null,
        maskedToken: null,
        projectId: null,
        projectIdSource: null,
        runtime,
        device,
        channel: null,
        permissionStatus: normalized,
        canAskAgain: normalized !== 'denied',
        fromCache: false,
        registeredAt: null,
        message:
          normalized === 'granted'
            ? 'Izin notifikasi browser aktif. Expo Push Token hanya tersedia di Android/iOS fisik.'
            : 'Izin notifikasi browser belum diberikan. Aktifkan melalui pengaturan situs browser.',
      };
    } catch {
      return {
        status: 'error',
        token: null,
        maskedToken: null,
        projectId: null,
        projectIdSource: null,
        runtime,
        device,
        channel: null,
        permissionStatus: 'denied',
        canAskAgain: false,
        fromCache: false,
        registeredAt: null,
        message: 'Gagal meminta izin notifikasi pada browser ini.',
      };
    }
  }

  // 1. Validasi perangkat fisik (Android & iOS)
  if (!device.isSupported) {
    const perm = await getPushPermissionSnapshotAsync();
    return {
      status: 'unsupported_device',
      token: null,
      maskedToken: null,
      projectId: null,
      projectIdSource: null,
      runtime,
      device,
      channel: null,
      permissionStatus: perm.status,
      canAskAgain: perm.canAskAgain,
      fromCache: false,
      registeredAt: null,
      message: device.message,
    };
  }

  // 2. Verifikasi & siapkan Android Notification Channel (khusus Android)
  const channel =
    Platform.OS === 'android' ? await ensureAndroidPushChannelAsync() : null;

  // 3. Cek & minta izin notifikasi
  let permission: PushPermissionSnapshot;
  try {
    const existing = await Notifications.getPermissionsAsync();
    permission = normalizePushPermission(existing);

    if (!permission.granted && permission.canAskAgain) {
      const requested = await Notifications.requestPermissionsAsync(
        Platform.OS === 'ios'
          ? { ios: { allowAlert: true, allowBadge: true, allowSound: true } }
          : undefined
      );
      permission = normalizePushPermission(requested);
    }
  } catch (error: unknown) {
    return {
      status: 'error',
      token: null,
      maskedToken: null,
      projectId: null,
      projectIdSource: null,
      runtime,
      device,
      channel,
      permissionStatus: 'undetermined',
      canAskAgain: true,
      fromCache: false,
      registeredAt: null,
      message: formatConcisePushError(error),
    };
  }

  if (!permission.granted) {
    return {
      status: 'permission_denied',
      token: null,
      maskedToken: null,
      projectId: null,
      projectIdSource: null,
      runtime,
      device,
      channel,
      permissionStatus: permission.status,
      canAskAgain: permission.canAskAgain,
      fromCache: false,
      registeredAt: null,
      message: permission.canAskAgain
        ? 'Izin notifikasi ditolak. Tekan Daftarkan Perangkat lalu pilih Izinkan.'
        : 'Izin notifikasi ditolak permanen. Aktifkan melalui Pengaturan perangkat.',
    };
  }

  // 4. Ambil EAS projectId aktual
  const projectResolution = resolveExpoProjectId();
  if (!projectResolution.isConfigured || !projectResolution.projectId) {
    return {
      status: 'missing_project_id',
      token: null,
      maskedToken: null,
      projectId: null,
      projectIdSource: null,
      runtime,
      device,
      channel,
      permissionStatus: permission.status,
      canAskAgain: permission.canAskAgain,
      fromCache: false,
      registeredAt: null,
      message:
        'EAS projectId belum ditemukan di konfigurasi Expo. Restart Metro dengan npx expo start -c.',
    };
  }

  const projectId = projectResolution.projectId;

  // 5. Deteksi keterbatasan Expo Go Android (SDK 53+)
  if (!runtime.supportsRemotePush) {
    return {
      status: 'unsupported_runtime',
      token: null,
      maskedToken: null,
      projectId,
      projectIdSource: projectResolution.source,
      runtime,
      device,
      channel,
      permissionStatus: permission.status,
      canAskAgain: permission.canAskAgain,
      fromCache: false,
      registeredAt: null,
      message:
        'Expo Go Android (SDK 53+) tidak mendukung remote push FCM. Gunakan Development Build Android.',
    };
  }

  // 6. Cache sesi agar tidak memicu registrasi ganda
  if (
    !forceRefresh &&
    cachedRegistration !== null &&
    cachedRegistration.projectId === projectId
  ) {
    void syncDevicePushTokenToSupabase(cachedRegistration.token);
    return {
      status: 'registered',
      token: cachedRegistration.token,
      maskedToken: maskExpoPushToken(cachedRegistration.token),
      projectId,
      projectIdSource: projectResolution.source,
      runtime,
      device,
      channel,
      permissionStatus: permission.status,
      canAskAgain: permission.canAskAgain,
      fromCache: true,
      registeredAt: cachedRegistration.registeredAt,
      message: 'Perangkat sudah terdaftar.',
    };
  }

  // 7. Ambil ExponentPushToken nyata dari Expo Push Service
  try {
    const tokenResponse = await Notifications.getExpoPushTokenAsync({
      projectId,
    });
    const rawToken = tokenResponse.data?.trim();

    if (!rawToken) {
      return {
        status: 'error',
        token: null,
        maskedToken: null,
        projectId,
        projectIdSource: projectResolution.source,
        runtime,
        device,
        channel,
        permissionStatus: permission.status,
        canAskAgain: permission.canAskAgain,
        fromCache: false,
        registeredAt: null,
        message: 'Expo Push Service tidak mengembalikan token. Coba lagi.',
      };
    }

    const registeredAt = new Date().toISOString();
    cachedRegistration = { token: rawToken, projectId, registeredAt };
    await syncDevicePushTokenToSupabase(rawToken);

    return {
      status: 'registered',
      token: rawToken,
      maskedToken: maskExpoPushToken(rawToken),
      projectId,
      projectIdSource: projectResolution.source,
      runtime,
      device,
      channel,
      permissionStatus: permission.status,
      canAskAgain: permission.canAskAgain,
      fromCache: false,
      registeredAt,
      message: 'Perangkat berhasil terdaftar.',
    };
  } catch (error: unknown) {
    return {
      status: 'error',
      token: null,
      maskedToken: null,
      projectId,
      projectIdSource: projectResolution.source,
      runtime,
      device,
      channel,
      permissionStatus: permission.status,
      canAskAgain: permission.canAskAgain,
      fromCache: false,
      registeredAt: null,
      message: formatConcisePushError(error),
    };
  }
}

export async function registerForPushNotificationsAsync(
  options: PushRegistrationOptions = {}
): Promise<PushRegistrationResult> {
  if (inFlightRegistrationPromise) {
    return inFlightRegistrationPromise;
  }

  const forceRefresh = options.forceRefresh === true;
  inFlightRegistrationPromise = executePushRegistrationAsync(
    forceRefresh
  ).finally(() => {
    inFlightRegistrationPromise = null;
  });

  return inFlightRegistrationPromise;
}

/**
 * Mengirim notifikasi uji nyata sesuai platform (Android, iOS, atau Web)
 * untuk memverifikasi izin, channel Android, dan handler notifikasi secara runtime.
 */
export async function sendTestNotificationAsync(): Promise<TestNotificationResult> {
  if (Platform.OS === 'web') {
    const webCap = getWebNotificationCapability();
    if (!webCap.supported) {
      return {
        ok: false,
        notificationId: null,
        permissionStatus: 'denied',
        channel: null,
        message: 'Browser ini tidak mendukung Web Notification API.',
      };
    }

    try {
      const perm =
        window.Notification.permission === 'granted'
          ? 'granted'
          : await window.Notification.requestPermission();
      const status: PushPermissionStatus =
        perm === 'granted'
          ? 'granted'
          : perm === 'denied'
          ? 'denied'
          : 'undetermined';

      if (status !== 'granted') {
        return {
          ok: false,
          notificationId: null,
          permissionStatus: status,
          channel: null,
          message: 'Izin notifikasi browser belum diizinkan.',
        };
      }

      new window.Notification('Uji Notifikasi CareFam', {
        body: 'Notifikasi uji browser berhasil ditampilkan.',
      });

      return {
        ok: true,
        notificationId: `web-${Date.now()}`,
        permissionStatus: 'granted',
        channel: null,
        message: 'Notifikasi uji browser berhasil dikirim.',
      };
    } catch {
      return {
        ok: false,
        notificationId: null,
        permissionStatus: 'denied',
        channel: null,
        message: 'Browser memblokir tampilan notifikasi uji.',
      };
    }
  }

  // Android & iOS: verifikasi channel Android + izin + scheduleNotificationAsync nyata
  const channel =
    Platform.OS === 'android' ? await ensureAndroidPushChannelAsync() : null;

  try {
    let permission = await getPushPermissionSnapshotAsync();
    if (!permission.granted && permission.canAskAgain) {
      const requested = await Notifications.requestPermissionsAsync(
        Platform.OS === 'ios'
          ? { ios: { allowAlert: true, allowBadge: true, allowSound: true } }
          : undefined
      );
      permission = normalizePushPermission(requested);
    }

    if (!permission.granted) {
      return {
        ok: false,
        notificationId: null,
        permissionStatus: permission.status,
        channel,
        message: 'Izin notifikasi belum diberikan. Aktifkan izin terlebih dahulu.',
      };
    }

    const notificationId = await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Uji Notifikasi CareFam',
        body: 'Notifikasi uji berhasil diterima pada perangkat ini.',
        sound: true,
        data: {
          type: 'health_reminder',
          screen: 'push-notifications',
          reminderKind: 'test_notification',
        },
      },
      trigger:
        Platform.OS === 'android' && channel?.configured
          ? { channelId: PUSH_NOTIFICATION_CHANNEL_ID }
          : null,
    });

    return {
      ok: true,
      notificationId,
      permissionStatus: permission.status,
      channel,
      message: 'Notifikasi uji lokal berhasil dikirim ke perangkat.',
    };
  } catch (error: unknown) {
    return {
      ok: false,
      notificationId: null,
      permissionStatus: 'undetermined',
      channel,
      message: formatConcisePushError(error),
    };
  }
}

export async function syncDevicePushTokenToSupabase(
  rawToken: string
): Promise<boolean> {
  const trimmed = rawToken.trim();
  if (!trimmed.startsWith('ExponentPushToken[')) {
    return false;
  }

  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;

    const platform = getNormalizedPlatform();
    const deviceName = resolveReadableDeviceName(platform).slice(0, 120);
    const deviceId =
      `${platform}-${Device.modelName || 'device'}`
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .slice(0, 100) || platform;
    const nowIso = new Date().toISOString();

    const { error: multiErr } = await supabase.from('user_push_tokens').upsert(
      {
        user_id: user.id,
        expo_push_token: trimmed,
        device_id: deviceId,
        device_name: deviceName,
        platform,
        is_active: true,
        last_registered_at: nowIso,
        last_error: null,
        updated_at: nowIso,
      },
      { onConflict: 'user_id,expo_push_token' }
    );

    const { error: prefErr } = await supabase
      .from('user_notification_preferences')
      .upsert(
        {
          user_id: user.id,
          expo_push_token: trimmed,
          updated_at: nowIso,
        },
        { onConflict: 'user_id' }
      );

    return !multiErr || !prefErr;
  } catch {
    return false;
  }
}

export async function copyPushTokenToClipboardAsync(
  token: string
): Promise<boolean> {
  const trimmed = token.trim();
  if (!trimmed) return false;
  try {
    await Clipboard.setStringAsync(trimmed);
    return true;
  } catch {
    return false;
  }
}

export function resolveNotificationTargetRoute(
  data: unknown
): AllowedNotificationRoute | null {
  return resolveNotificationPayload(data).targetRoute;
}

export function recordIncomingNotification(
  notification: Notifications.Notification,
  source: NotificationArrivalSource
): ReceivedNotificationSummary {
  const content = notification.request.content;
  const summary: ReceivedNotificationSummary = {
    identifier: notification.request.identifier,
    title: content.title?.trim() || 'Pemberitahuan CareFam',
    body: content.body?.trim() || '(Tanpa pesan)',
    source,
    targetRoute: resolveNotificationTargetRoute(content.data),
    receivedAt: new Date().toISOString(),
  };

  lastNotificationSummary = summary;
  notificationSummarySubscribers.forEach((listener) => {
    listener(summary);
  });

  return summary;
}

export function getLastNotificationSummary(): ReceivedNotificationSummary | null {
  return lastNotificationSummary;
}

export function subscribeNotificationSummary(
  listener: (summary: ReceivedNotificationSummary | null) => void
): () => void {
  notificationSummarySubscribers.add(listener);
  return () => {
    notificationSummarySubscribers.delete(listener);
  };
}
