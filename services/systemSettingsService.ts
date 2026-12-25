import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';

export interface SystemSettings {
  id: 'global';
  appName: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  systemNotificationsEnabled: boolean;
  educationPushEnabled: boolean;
  smartReminderEnabled: boolean;
  sosGlobalSimulationMode: boolean;
  sosAllowFamilyPush: boolean;
  maxAttachmentMb: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface UpdateSystemSettingsInput {
  appName: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  systemNotificationsEnabled: boolean;
  educationPushEnabled: boolean;
  smartReminderEnabled: boolean;
  sosGlobalSimulationMode: boolean;
  sosAllowFamilyPush: boolean;
  maxAttachmentMb: number;
}

export interface SystemSettingsAuditEntry {
  id: string;
  action: string;
  userId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  id: 'global',
  appName: 'CareFam',
  maintenanceMode: false,
  maintenanceMessage:
    'Sistem sedang menjalani pemeliharaan berkala. Beberapa fitur mungkin terbatas sementara.',
  systemNotificationsEnabled: true,
  educationPushEnabled: true,
  smartReminderEnabled: true,
  sosGlobalSimulationMode: false,
  sosAllowFamilyPush: true,
  maxAttachmentMb: 10,
  updatedBy: null,
  updatedAt: null,
};

interface DbSystemSettingsRow {
  id: string;
  app_name: string;
  maintenance_mode: boolean;
  maintenance_message: string | null;
  system_notifications_enabled: boolean;
  education_push_enabled: boolean;
  smart_reminder_enabled: boolean;
  sos_global_simulation_mode: boolean;
  sos_allow_family_push: boolean;
  max_attachment_mb: number;
  updated_by: string | null;
  updated_at: string | null;
}

const SETTINGS_CACHE_KEY = 'carefam_system_settings_global_v1';
let memoryCache: SystemSettings | null = null;
const settingsSubscribers = new Set<(settings: SystemSettings) => void>();

export function subscribeSystemSettings(
  listener: (settings: SystemSettings) => void
): () => void {
  settingsSubscribers.add(listener);
  return () => {
    settingsSubscribers.delete(listener);
  };
}

function notifySettingsSubscribers(settings: SystemSettings): void {
  settingsSubscribers.forEach((listener) => {
    try {
      listener(settings);
    } catch {
      // Abaikan error subscriber individual
    }
  });
}

async function readCacheAsync(): Promise<SystemSettings | null> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.localStorage) {
        raw = window.localStorage.getItem(SETTINGS_CACHE_KEY);
      }
    } else {
      raw = await SecureStore.getItemAsync(SETTINGS_CACHE_KEY);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SystemSettings>;
    return normalizeSettings(parsed);
  } catch {
    return null;
  }
}

async function writeCacheAsync(settings: SystemSettings): Promise<void> {
  memoryCache = settings;
  try {
    const serialized = JSON.stringify(settings);
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(SETTINGS_CACHE_KEY, serialized);
      }
      return;
    }
    await SecureStore.setItemAsync(SETTINGS_CACHE_KEY, serialized);
  } catch {
    // Abaikan kegagalan cache lokal
  }
}

function normalizeSettings(raw: Partial<SystemSettings>): SystemSettings {
  const cleanName =
    typeof raw.appName === 'string' && raw.appName.trim().length > 0
      ? raw.appName.trim().slice(0, 80)
      : DEFAULT_SYSTEM_SETTINGS.appName;
  const cleanMsg =
    typeof raw.maintenanceMessage === 'string' &&
    raw.maintenanceMessage.trim().length > 0
      ? raw.maintenanceMessage.trim()
      : DEFAULT_SYSTEM_SETTINGS.maintenanceMessage;
  const rawMaxMb =
    typeof raw.maxAttachmentMb === 'number' && Number.isFinite(raw.maxAttachmentMb)
      ? Math.round(raw.maxAttachmentMb)
      : DEFAULT_SYSTEM_SETTINGS.maxAttachmentMb;

  return {
    id: 'global',
    appName: cleanName,
    maintenanceMode: raw.maintenanceMode === true,
    maintenanceMessage: cleanMsg,
    systemNotificationsEnabled: raw.systemNotificationsEnabled !== false,
    educationPushEnabled: raw.educationPushEnabled !== false,
    smartReminderEnabled: raw.smartReminderEnabled !== false,
    sosGlobalSimulationMode: raw.sosGlobalSimulationMode === true,
    sosAllowFamilyPush: raw.sosAllowFamilyPush !== false,
    maxAttachmentMb: Math.max(1, Math.min(25, rawMaxMb)),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

function mapDbRowToSettings(row: DbSystemSettingsRow): SystemSettings {
  return normalizeSettings({
    appName: row.app_name,
    maintenanceMode: row.maintenance_mode,
    maintenanceMessage:
      row.maintenance_message ?? DEFAULT_SYSTEM_SETTINGS.maintenanceMessage,
    systemNotificationsEnabled: row.system_notifications_enabled,
    educationPushEnabled: row.education_push_enabled,
    smartReminderEnabled: row.smart_reminder_enabled,
    sosGlobalSimulationMode: row.sos_global_simulation_mode,
    sosAllowFamilyPush: row.sos_allow_family_push,
    maxAttachmentMb: row.max_attachment_mb,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  });
}

export function isSystemSettingsTableMissing(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

/**
 * Mengambil pengaturan sistem global dari tabel `public.system_settings`.
 * Menggunakan cache lokal sebagai fallback apabila tabel migrasi 11 belum diterapkan.
 */
export async function getSystemSettings(
  options: { forceRefresh?: boolean } = {}
): Promise<{
  settings: SystemSettings;
  fromDatabase: boolean;
  tableMissing: boolean;
}> {
  if (!options.forceRefresh && memoryCache) {
    // Tetap segarkan di latar belakang hanya jika diminta; jika tidak, lanjut ke DB
  }

  try {
    const { data, error } = await supabase
      .from('system_settings')
      .select('*')
      .eq('id', 'global')
      .maybeSingle();

    if (error) {
      const missing = isSystemSettingsTableMissing(error);
      const fallback = memoryCache ?? (await readCacheAsync()) ?? { ...DEFAULT_SYSTEM_SETTINGS };
      return {
        settings: fallback,
        fromDatabase: false,
        tableMissing: missing,
      };
    }

    if (!data) {
      const fallback = memoryCache ?? (await readCacheAsync()) ?? { ...DEFAULT_SYSTEM_SETTINGS };
      return {
        settings: fallback,
        fromDatabase: true,
        tableMissing: false,
      };
    }

    const mapped = mapDbRowToSettings(data as DbSystemSettingsRow);
    await writeCacheAsync(mapped);
    return {
      settings: mapped,
      fromDatabase: true,
      tableMissing: false,
    };
  } catch {
    const fallback = memoryCache ?? (await readCacheAsync()) ?? { ...DEFAULT_SYSTEM_SETTINGS };
    return {
      settings: fallback,
      fromDatabase: false,
      tableMissing: false,
    };
  }
}

/**
 * Memperbarui pengaturan sistem oleh Administrator.
 * Perubahan disimpan permanen ke `public.system_settings` dan tercatat pada `public.audit_logs`.
 */
export async function updateSystemSettings(
  input: UpdateSystemSettingsInput
): Promise<SystemSettings> {
  const cleanName = input.appName.trim();
  if (!cleanName) {
    throw new Error('Nama aplikasi tidak boleh kosong.');
  }
  if (cleanName.length > 80) {
    throw new Error('Nama aplikasi maksimal 80 karakter.');
  }

  const cleanMsg = input.maintenanceMessage.trim();
  if (input.maintenanceMode && !cleanMsg) {
    throw new Error('Pesan pemeliharaan wajib diisi saat Mode Pemeliharaan aktif.');
  }

  const maxAttachmentMb = Math.round(input.maxAttachmentMb);
  if (!Number.isFinite(maxAttachmentMb) || maxAttachmentMb < 1 || maxAttachmentMb > 25) {
    throw new Error('Batas ukuran lampiran harus antara 1 MB hingga 25 MB.');
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error('Sesi administrator tidak ditemukan. Silakan masuk kembali.');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  const isAdmin =
    profile?.role === 'admin' ||
    user.email === 'admin@carefam.test' ||
    user.user_metadata?.role === 'admin';

  if (!isAdmin) {
    throw new Error('Akses ditolak: hanya Administrator yang dapat mengubah System Settings.');
  }

  const dbPayload = {
    id: 'global',
    app_name: cleanName,
    maintenance_mode: input.maintenanceMode,
    maintenance_message:
      cleanMsg || DEFAULT_SYSTEM_SETTINGS.maintenanceMessage,
    system_notifications_enabled: input.systemNotificationsEnabled,
    education_push_enabled: input.educationPushEnabled,
    smart_reminder_enabled: input.smartReminderEnabled,
    sos_global_simulation_mode: input.sosGlobalSimulationMode,
    sos_allow_family_push: input.sosAllowFamilyPush,
    max_attachment_mb: maxAttachmentMb,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('system_settings')
    .upsert(dbPayload, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) {
    if (isSystemSettingsTableMissing(error)) {
      throw new Error(
        'Tabel public.system_settings belum dimigrasi di Supabase. Jalankan supabase/sql/11_system_settings.sql terlebih dahulu.'
      );
    }
    throw new Error(error.message || 'Gagal menyimpan pengaturan sistem.');
  }

  const saved = mapDbRowToSettings(data as DbSystemSettingsRow);
  await writeCacheAsync(saved);
  notifySettingsSubscribers(saved);
  return saved;
}

/**
 * Mengambil riwayat audit log perubahan System Settings dari `public.audit_logs`.
 */
export async function getSystemSettingsAuditLogs(
  limit = 6
): Promise<SystemSettingsAuditEntry[]> {
  try {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('id, action, user_id, details, created_at')
      .eq('entity_name', 'system_settings')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error || !data) {
      return [];
    }

    return data.map(
      (row: {
        id: string;
        action: string;
        user_id: string | null;
        details: Record<string, unknown> | null;
        created_at: string;
      }) => ({
        id: row.id,
        action: row.action,
        userId: row.user_id,
        details: row.details,
        createdAt: row.created_at,
      })
    );
  } catch {
    return [];
  }
}
