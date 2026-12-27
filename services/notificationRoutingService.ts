// RUBRIK: Modul 6 — Penerima Pemberitahuan & Perutean Dalam Aplikasi (Syahrial)

import type * as Notifications from 'expo-notifications';
import type { Href } from 'expo-router';

/**
 * Tipe payload notifikasi yang disepakati antara modul Naufal (lokal),
 * Robi (remote push), dan Syahrial (in-app routing).
 * Payload tidak boleh memuat data pribadi sensitif (token, email, koordinat rinci).
 */
export type NotificationPayloadType =
  | 'health_reminder'
  | 'medical_record_update'
  | 'family_update'
  | 'education_update'
  | 'report_update'
  | 'system_notice';

export type AllowedNotificationRoute =
  | '/dashboard'
  | '/medical-records'
  | `/medical-records/${string}`
  | '/family'
  | `/family/${string}`
  | '/health-reminder'
  | `/health-reminder?reminderId=${string}`
  | '/notification-settings'
  | '/push-notifications'
  | '/hospital-finder'
  | '/emergency-sos'
  | `/emergency-sos?sosId=${string}`
  | '/education'
  | `/education/${string}`
  | '/admin/dashboard'
  | '/admin/reports'
  | '/admin/sos';

export type NotificationResolutionStatus =
  | 'valid'
  | 'invalid_payload'
  | 'invalid_type'
  | 'missing_screen'
  | 'unknown_screen'
  | 'invalid_parameter'
  | 'unauthorized_role';

export interface NotificationPayloadResolveOptions {
  isAdmin?: boolean;
}

export interface NotificationRouteResolution {
  isValid: boolean;
  status: NotificationResolutionStatus;
  targetRoute: AllowedNotificationRoute | null;
  fallbackRoute: AllowedNotificationRoute;
  resolvedRoute: AllowedNotificationRoute;
  screenKey: string | null;
  payloadType: NotificationPayloadType | null;
  validatedParamId: string | null;
  reason: string;
}

export interface ValidatedNotificationPayload {
  type?: NotificationPayloadType;
  screen: string;
  reportId?: string;
  recordId?: string;
  memberId?: string;
  articleId?: string;
  reminderKind?: string;
  category?: string;
}

const ALLOWED_NOTIFICATION_TYPES: ReadonlySet<NotificationPayloadType> = new Set([
  'health_reminder',
  'medical_record_update',
  'family_update',
  'education_update',
  'report_update',
  'system_notice',
]);

/**
 * Allowlist mapping internal dari `screen` payload ke route statis aktual CareFam.
 * Memastikan string dari payload tidak pernah diteruskan mentah ke Expo Router.
 */
const ALLOWED_STATIC_USER_ROUTES: Readonly<
  Record<string, AllowedNotificationRoute>
> = {
  dashboard: '/dashboard',
  'medical-records': '/medical-records',
  family: '/family',
  'health-reminder': '/health-reminder',
  'notification-settings': '/notification-settings',
  'push-notifications': '/push-notifications',
  'hospital-finder': '/hospital-finder',
  'emergency-sos': '/emergency-sos',
  education: '/education',
};

const ALLOWED_STATIC_ADMIN_ROUTES: Readonly<
  Record<string, AllowedNotificationRoute>
> = {
  'admin-dashboard': '/admin/dashboard',
  'admin-reports': '/admin/reports',
  'admin-sos': '/admin/sos',
};

/**
 * Format ID parameter route yang diizinkan:
 * string non-kosong 1..64 karakter, hanya alfanumerik, underscore, atau hyphen.
 * Mencegah path traversal ('..', '/'), query injection ('?', '#'), atau whitespace.
 */
const SAFE_ROUTE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAllowedNotificationType(
  value: string
): value is NotificationPayloadType {
  return ALLOWED_NOTIFICATION_TYPES.has(value as NotificationPayloadType);
}

export function isValidRouteParamId(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  return SAFE_ROUTE_ID_PATTERN.test(trimmed);
}

export function normalizeNotificationScreenKey(rawScreen: string): string {
  return rawScreen.trim().replace(/^\/+/, '').toLowerCase();
}

export function getSafeFallbackRoute(
  isAdmin = false
): AllowedNotificationRoute {
  return isAdmin ? '/admin/dashboard' : '/dashboard';
}

function buildInvalidResolution(
  status: Exclude<NotificationResolutionStatus, 'valid'>,
  fallbackRoute: AllowedNotificationRoute,
  reason: string,
  screenKey: string | null = null,
  payloadType: NotificationPayloadType | null = null
): NotificationRouteResolution {
  return {
    isValid: false,
    status,
    targetRoute: null,
    fallbackRoute,
    resolvedRoute: fallbackRoute,
    screenKey,
    payloadType,
    validatedParamId: null,
    reason,
  };
}

/**
 * CHECKPOINT 1: Validasi & Pemetaan Kontrak Payload Notifikasi CareFam.
 * Mengubah payload `content.data` menjadi keputusan route yang terverifikasi allowlist
 * atau fallback aman jika payload invalid / screen tidak dikenal / parameter ID cacat.
 */
export function resolveNotificationPayload(
  data: unknown,
  options: NotificationPayloadResolveOptions = {}
): NotificationRouteResolution {
  const isAdmin = options.isAdmin === true;
  const fallbackRoute = getSafeFallbackRoute(isAdmin);

  if (!isRecord(data)) {
    return buildInvalidResolution(
      'invalid_payload',
      fallbackRoute,
      'Payload notifikasi kosong atau bukan objek JSON yang valid.'
    );
  }

  let validatedType: NotificationPayloadType | null = null;
  if (data.type !== undefined) {
    if (typeof data.type !== 'string') {
      return buildInvalidResolution(
        'invalid_type',
        fallbackRoute,
        'Field type pada payload harus berupa string.'
      );
    }
    const normalizedType = data.type.trim().toLowerCase();
    if (!isAllowedNotificationType(normalizedType)) {
      return buildInvalidResolution(
        'invalid_type',
        fallbackRoute,
        'Field type pada payload tidak termasuk kontrak yang dikenali.'
      );
    }
    validatedType = normalizedType;
  }

  if (typeof data.screen !== 'string' || data.screen.trim().length === 0) {
    return buildInvalidResolution(
      'missing_screen',
      fallbackRoute,
      'Field screen pada payload tidak tersedia atau kosong.',
      null,
      validatedType
    );
  }

  const screenKey = normalizeNotificationScreenKey(data.screen);

  // 1. Cek allowlist rute statis User
  const staticUserRoute = ALLOWED_STATIC_USER_ROUTES[screenKey];
  if (staticUserRoute) {
    // Jika notifikasi SOS membawa sosId tervalidasi, arahkan langsung ke detail kejadian SOS tersebut
    if (screenKey === 'emergency-sos' && isValidRouteParamId(data.sosId)) {
      const cleanSosId = data.sosId.trim();
      const sosDetailRoute: AllowedNotificationRoute = `/emergency-sos?sosId=${cleanSosId}`;
      return {
        isValid: true,
        status: 'valid',
        targetRoute: sosDetailRoute,
        fallbackRoute,
        resolvedRoute: sosDetailRoute,
        screenKey,
        payloadType: validatedType,
        validatedParamId: cleanSosId,
        reason: `Screen 'emergency-sos' dengan sosId tervalidasi dipetakan ke ${sosDetailRoute}.`,
      };
    }

    // Jika notifikasi pengingat kesehatan membawa reminderId tervalidasi, arahkan langsung ke pengingat terkait
    if (screenKey === 'health-reminder' && isValidRouteParamId(data.reminderId)) {
      const cleanReminderId = data.reminderId.trim();
      const reminderDetailRoute: AllowedNotificationRoute = `/health-reminder?reminderId=${cleanReminderId}`;
      return {
        isValid: true,
        status: 'valid',
        targetRoute: reminderDetailRoute,
        fallbackRoute,
        resolvedRoute: reminderDetailRoute,
        screenKey,
        payloadType: validatedType,
        validatedParamId: cleanReminderId,
        reason: `Screen 'health-reminder' dengan reminderId tervalidasi dipetakan ke ${reminderDetailRoute}.`,
      };
    }

    return {
      isValid: true,
      status: 'valid',
      targetRoute: staticUserRoute,
      fallbackRoute,
      resolvedRoute: staticUserRoute,
      screenKey,
      payloadType: validatedType,
      validatedParamId: null,
      reason: `Screen '${screenKey}' dipetakan ke route ${staticUserRoute}.`,
    };
  }

  // 2. Cek allowlist rute statis Admin
  const staticAdminRoute = ALLOWED_STATIC_ADMIN_ROUTES[screenKey];
  if (staticAdminRoute) {
    if (!isAdmin) {
      return buildInvalidResolution(
        'unauthorized_role',
        fallbackRoute,
        `Screen '${screenKey}' khusus admin; dialihkan ke fallback aman.`,
        screenKey,
        validatedType
      );
    }
    return {
      isValid: true,
      status: 'valid',
      targetRoute: staticAdminRoute,
      fallbackRoute,
      resolvedRoute: staticAdminRoute,
      screenKey,
      payloadType: validatedType,
      validatedParamId: null,
      reason: `Screen admin '${screenKey}' dipetakan ke route ${staticAdminRoute}.`,
    };
  }

  // 3. Cek allowlist rute dinamis dengan validasi parameter ID wajib
  if (screenKey === 'medical-record-detail') {
    const rawId = data.recordId ?? data.id;
    if (!isValidRouteParamId(rawId)) {
      return buildInvalidResolution(
        'invalid_parameter',
        fallbackRoute,
        'Parameter recordId kosong atau format ID tidak valid.',
        screenKey,
        validatedType
      );
    }
    const cleanId = rawId.trim();
    const targetRoute: AllowedNotificationRoute = `/medical-records/${cleanId}`;
    return {
      isValid: true,
      status: 'valid',
      targetRoute,
      fallbackRoute,
      resolvedRoute: targetRoute,
      screenKey,
      payloadType: validatedType,
      validatedParamId: cleanId,
      reason: `Screen '${screenKey}' dengan recordId tervalidasi dipetakan ke ${targetRoute}.`,
    };
  }

  if (screenKey === 'family-detail') {
    const rawId = data.memberId ?? data.id;
    if (!isValidRouteParamId(rawId)) {
      return buildInvalidResolution(
        'invalid_parameter',
        fallbackRoute,
        'Parameter memberId kosong atau format ID tidak valid.',
        screenKey,
        validatedType
      );
    }
    const cleanId = rawId.trim();
    const targetRoute: AllowedNotificationRoute = `/family/${cleanId}`;
    return {
      isValid: true,
      status: 'valid',
      targetRoute,
      fallbackRoute,
      resolvedRoute: targetRoute,
      screenKey,
      payloadType: validatedType,
      validatedParamId: cleanId,
      reason: `Screen '${screenKey}' dengan memberId tervalidasi dipetakan ke ${targetRoute}.`,
    };
  }

  if (screenKey === 'education-detail') {
    const rawId = data.articleId ?? data.id;
    if (!isValidRouteParamId(rawId)) {
      return buildInvalidResolution(
        'invalid_parameter',
        fallbackRoute,
        'Parameter articleId kosong atau format ID tidak valid.',
        screenKey,
        validatedType
      );
    }
    const cleanId = rawId.trim();
    const targetRoute: AllowedNotificationRoute = `/education/${cleanId}`;
    return {
      isValid: true,
      status: 'valid',
      targetRoute,
      fallbackRoute,
      resolvedRoute: targetRoute,
      screenKey,
      payloadType: validatedType,
      validatedParamId: cleanId,
      reason: `Screen '${screenKey}' dengan articleId tervalidasi dipetakan ke ${targetRoute}.`,
    };
  }

  if (screenKey === 'report-detail') {
    const rawId = data.reportId;
    if (!isValidRouteParamId(rawId)) {
      return buildInvalidResolution(
        'invalid_parameter',
        fallbackRoute,
        'Parameter reportId kosong atau format ID tidak valid.',
        screenKey,
        validatedType
      );
    }
    if (!isAdmin) {
      return buildInvalidResolution(
        'unauthorized_role',
        fallbackRoute,
        'Rute laporan hanya tersedia pada panel admin; user diarahkan ke fallback aman.',
        screenKey,
        validatedType
      );
    }
    const cleanId = rawId.trim();
    const targetRoute: AllowedNotificationRoute = '/admin/reports';
    return {
      isValid: true,
      status: 'valid',
      targetRoute,
      fallbackRoute,
      resolvedRoute: targetRoute,
      screenKey,
      payloadType: validatedType,
      validatedParamId: cleanId,
      reason:
        'Screen report-detail dengan reportId tervalidasi dipetakan ke panel /admin/reports.',
    };
  }

  return buildInvalidResolution(
    'unknown_screen',
    fallbackRoute,
    `Screen '${screenKey}' tidak terdaftar di allowlist CareFam.`,
    screenKey,
    validatedType
  );
}

export function extractNotificationData(
  notification: Notifications.Notification
): unknown {
  return notification.request.content.data;
}

export function extractNotificationResponseData(
  response: Notifications.NotificationResponse
): unknown {
  return response.notification.request.content.data;
}

export interface NotificationRouterAdapter {
  push: (href: Href) => void;
  replace: (href: Href) => void;
}

export interface RouteToNotificationOptions {
  data: unknown;
  router: NotificationRouterAdapter;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isRouterReady: boolean;
  currentPathname?: string | null;
}

export type NotificationNavigationOutcome =
  | 'navigated_target'
  | 'navigated_fallback'
  | 'already_on_destination'
  | 'skipped_router_not_ready'
  | 'skipped_unauthenticated';

export interface NotificationNavigationResult {
  navigated: boolean;
  outcome: NotificationNavigationOutcome;
  destination: AllowedNotificationRoute | null;
  resolution: NotificationRouteResolution | null;
}

/**
 * CHECKPOINT 3: Fungsi terpusat untuk merutekan pengguna secara aman
 * dari payload notifikasi ke halaman CareFam yang valid.
 * - Tidak menavigasi sebelum router siap (`isRouterReady`).
 * - Tidak membuka rute privat bila pengguna belum login (`isAuthenticated`).
 * - Memakai allowlist internal & validasi parameter ID.
 * - Menggunakan fallback aman bila payload invalid / screen tidak dikenal.
 */
export function routeToNotificationDestination(
  options: RouteToNotificationOptions
): NotificationNavigationResult {
  const {
    data,
    router,
    isAuthenticated,
    isAdmin,
    isRouterReady,
    currentPathname,
  } = options;

  if (!isRouterReady) {
    return {
      navigated: false,
      outcome: 'skipped_router_not_ready',
      destination: null,
      resolution: null,
    };
  }

  if (!isAuthenticated) {
    return {
      navigated: false,
      outcome: 'skipped_unauthenticated',
      destination: null,
      resolution: null,
    };
  }

  const resolution = resolveNotificationPayload(data, { isAdmin });
  const destination = resolution.resolvedRoute;

  if (
    currentPathname &&
    currentPathname === destination &&
    !destination.includes('?')
  ) {
    return {
      navigated: false,
      outcome: 'already_on_destination',
      destination,
      resolution,
    };
  }

  if (resolution.isValid) {
    router.push(destination);
    return {
      navigated: true,
      outcome: 'navigated_target',
      destination,
      resolution,
    };
  }

  router.replace(destination);
  return {
    navigated: true,
    outcome: 'navigated_fallback',
    destination,
    resolution,
  };
}
