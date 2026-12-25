import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../context/AuthContext';
import {
  DEFAULT_SYSTEM_SETTINGS,
  getSystemSettings,
  getSystemSettingsAuditLogs,
  SystemSettingsAuditEntry,
  updateSystemSettings,
} from '../../services/systemSettingsService';
import { adminColors } from '../../styles/adminDashboard.styles';
import { styles } from '../../styles/adminSettings.styles';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from '../../utils/haptics';

const ATTACHMENT_LIMIT_OPTIONS = [5, 10, 15, 20] as const;

function formatAuditTime(isoStr: string): string {
  try {
    return new Date(isoStr).toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoStr;
  }
}

export default function AdminSystemSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const isAdmin =
    user?.email === 'admin@carefam.test' ||
    user?.user_metadata?.role === 'admin';

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTableMissing, setIsTableMissing] = useState(false);

  const [appName, setAppName] = useState(DEFAULT_SYSTEM_SETTINGS.appName);
  const [maintenanceMode, setMaintenanceMode] = useState(
    DEFAULT_SYSTEM_SETTINGS.maintenanceMode
  );
  const [maintenanceMessage, setMaintenanceMessage] = useState(
    DEFAULT_SYSTEM_SETTINGS.maintenanceMessage
  );
  const [systemNotificationsEnabled, setSystemNotificationsEnabled] = useState(
    DEFAULT_SYSTEM_SETTINGS.systemNotificationsEnabled
  );
  const [educationPushEnabled, setEducationPushEnabled] = useState(
    DEFAULT_SYSTEM_SETTINGS.educationPushEnabled
  );
  const [smartReminderEnabled, setSmartReminderEnabled] = useState(
    DEFAULT_SYSTEM_SETTINGS.smartReminderEnabled
  );
  const [sosGlobalSimulationMode, setSosGlobalSimulationMode] = useState(
    DEFAULT_SYSTEM_SETTINGS.sosGlobalSimulationMode
  );
  const [sosAllowFamilyPush, setSosAllowFamilyPush] = useState(
    DEFAULT_SYSTEM_SETTINGS.sosAllowFamilyPush
  );
  const [maxAttachmentMb, setMaxAttachmentMb] = useState<number>(
    DEFAULT_SYSTEM_SETTINGS.maxAttachmentMb
  );

  const [auditLogs, setAuditLogs] = useState<SystemSettingsAuditEntry[]>([]);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const loadSettings = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshing(true);
    else setIsLoading(true);

    try {
      const [res, logs] = await Promise.all([
        getSystemSettings({ forceRefresh: true }),
        getSystemSettingsAuditLogs(6),
      ]);

      const s = res.settings;
      setIsTableMissing(res.tableMissing);
      setAppName(s.appName);
      setMaintenanceMode(s.maintenanceMode);
      setMaintenanceMessage(s.maintenanceMessage);
      setSystemNotificationsEnabled(s.systemNotificationsEnabled);
      setEducationPushEnabled(s.educationPushEnabled);
      setSmartReminderEnabled(s.smartReminderEnabled);
      setSosGlobalSimulationMode(s.sosGlobalSimulationMode);
      setSosAllowFamilyPush(s.sosAllowFamilyPush);
      setMaxAttachmentMb(s.maxAttachmentMb);
      setAuditLogs(logs);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Gagal memuat pengaturan sistem.',
      });
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      router.replace('/dashboard');
      return;
    }
    void loadSettings();
  }, [isAdmin, loadSettings, router]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/admin/dashboard');
    }
  };

  const handleSave = async () => {
    if (isSaving) return;
    setFeedback(null);

    if (!appName.trim()) {
      void triggerErrorHaptic();
      setFeedback({
        type: 'error',
        message: 'Nama aplikasi tidak boleh kosong.',
      });
      return;
    }

    if (maintenanceMode && !maintenanceMessage.trim()) {
      void triggerErrorHaptic();
      setFeedback({
        type: 'error',
        message: 'Pesan pemeliharaan wajib diisi saat mode pemeliharaan aktif.',
      });
      return;
    }

    setIsSaving(true);
    try {
      const saved = await updateSystemSettings({
        appName: appName.trim(),
        maintenanceMode,
        maintenanceMessage: maintenanceMessage.trim(),
        systemNotificationsEnabled,
        educationPushEnabled,
        smartReminderEnabled,
        sosGlobalSimulationMode,
        sosAllowFamilyPush,
        maxAttachmentMb,
      });

      setAppName(saved.appName);
      setMaintenanceMode(saved.maintenanceMode);
      setMaintenanceMessage(saved.maintenanceMessage);
      setIsTableMissing(false);
      setFeedback({
        type: 'success',
        message:
          'Pengaturan sistem berhasil disimpan ke Supabase dan dicatat di Audit Log.',
      });
      void triggerSuccessHaptic();

      const updatedLogs = await getSystemSettingsAuditLogs(6);
      setAuditLogs(updatedLogs);
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan pengaturan sistem.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  if (!isAdmin) {
    return null;
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={[
          adminColors.pastelBlue,
          adminColors.lavender,
          adminColors.background,
        ]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={[
          styles.headerGradient,
          { paddingTop: Math.max(insets.top + 8, 22) },
        ]}
      >
        <View style={styles.headerTopRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali ke Panel Admin"
            style={({ pressed }) => [
              styles.backButton,
              pressed && { opacity: 0.78 },
            ]}
            onPress={handleBack}
          >
            <Ionicons
              name="arrow-back"
              size={16}
              color={adminColors.royalBlue}
            />
            <Text style={styles.backButtonText}>Dashboard</Text>
          </Pressable>

          <View style={styles.rolePill}>
            <Ionicons
              name="shield-checkmark"
              size={13}
              color={adminColors.indigo}
            />
            <Text style={styles.rolePillText}>Admin Only</Text>
          </View>
        </View>

        <Text style={styles.headerTitle}>System Settings</Text>
        <Text style={styles.headerSubtitle}>
          Konfigurasi global aplikasi, notifikasi sistem, dan kontrol mode simulasi SOS.
        </Text>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 24, 32) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void loadSettings(true);
            }}
            tintColor={adminColors.royalBlue}
          />
        }
      >
        {isTableMissing ? (
          <View style={styles.bannerWarning}>
            <Ionicons name="warning-outline" size={18} color="#B45309" />
            <Text style={styles.bannerWarningText}>
              Tabel public.system_settings belum tersedia di database Supabase. Jalankan migration{' '}
              <Text style={{ fontWeight: '800' }}>
                supabase/sql/11_system_settings.sql
              </Text>{' '}
              agar perubahan tersimpan permanen.
            </Text>
          </View>
        ) : null}

        {feedback ? (
          <View
            style={
              feedback.type === 'success'
                ? styles.bannerSuccess
                : styles.bannerError
            }
          >
            <Ionicons
              name={
                feedback.type === 'success'
                  ? 'checkmark-circle'
                  : 'alert-circle'
              }
              size={18}
              color={feedback.type === 'success' ? '#059669' : '#DC2626'}
            />
            <Text
              style={
                feedback.type === 'success'
                  ? styles.bannerSuccessText
                  : styles.bannerErrorText
              }
            >
              {feedback.message}
            </Text>
          </View>
        ) : null}

        {isLoading ? (
          <View style={[styles.sectionCard, { alignItems: 'center', paddingVertical: 36 }]}>
            <ActivityIndicator size="large" color={adminColors.royalBlue} />
            <Text style={styles.sectionDesc}>Memuat pengaturan sistem...</Text>
          </View>
        ) : (
          <>
            {/* 1. Pengaturan Umum Aplikasi */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <View
                  style={[
                    styles.sectionIconWrap,
                    { backgroundColor: '#EFF6FF' },
                  ]}
                >
                  <Ionicons
                    name="apps-outline"
                    size={18}
                    color={adminColors.royalBlue}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitle}>Pengaturan Umum Aplikasi</Text>
                  <Text style={styles.sectionDesc}>
                    Identitas aplikasi, status pemeliharaan, dan batas lampiran medis.
                  </Text>
                </View>
              </View>

              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Nama Aplikasi</Text>
                <TextInput
                  style={styles.textInput}
                  value={appName}
                  onChangeText={setAppName}
                  placeholder="CareFam"
                  placeholderTextColor={adminColors.textMuted}
                  maxLength={80}
                />
              </View>

              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>
                  Batas Maksimal Lampiran Rekam Medis
                </Text>
                <View style={styles.chipRow}>
                  {ATTACHMENT_LIMIT_OPTIONS.map((size) => {
                    const selected = maxAttachmentMb === size;
                    return (
                      <Pressable
                        key={size}
                        style={[
                          styles.sizeChip,
                          selected && styles.sizeChipActive,
                        ]}
                        onPress={() => {
                          void triggerSelectionHaptic();
                          setMaxAttachmentMb(size);
                        }}
                      >
                        <Text
                          style={[
                            styles.sizeChipText,
                            selected && styles.sizeChipTextActive,
                          ]}
                        >
                          {size} MB
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleTextWrap}>
                  <Text style={styles.toggleTitle}>Mode Pemeliharaan (Maintenance)</Text>
                  <Text style={styles.toggleSubtitle}>
                    Menampilkan pemberitahuan pemeliharaan di Beranda pengguna.
                  </Text>
                </View>
                <Switch
                  value={maintenanceMode}
                  onValueChange={(val) => {
                    void triggerSelectionHaptic();
                    setMaintenanceMode(val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                  thumbColor={
                    maintenanceMode ? adminColors.royalBlue : '#F8FAFC'
                  }
                />
              </View>

              {maintenanceMode ? (
                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>Pesan Pemeliharaan</Text>
                  <TextInput
                    style={[styles.textInput, styles.textArea]}
                    value={maintenanceMessage}
                    onChangeText={setMaintenanceMessage}
                    multiline
                    placeholder="Tuliskan pesan pemeliharaan untuk pengguna..."
                    placeholderTextColor={adminColors.textMuted}
                  />
                </View>
              ) : null}
            </View>

            {/* 2. Pengaturan Notifikasi Sistem */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <View
                  style={[
                    styles.sectionIconWrap,
                    { backgroundColor: '#F5F3FF' },
                  ]}
                >
                  <Ionicons
                    name="notifications-outline"
                    size={18}
                    color={adminColors.softPurple}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitle}>Pengaturan Notifikasi Sistem</Text>
                  <Text style={styles.sectionDesc}>
                    Mengontrol pengiriman notifikasi terpusat ke perangkat pengguna.
                  </Text>
                </View>
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleTextWrap}>
                  <Text style={styles.toggleTitle}>Aktifkan Notifikasi Sistem</Text>
                  <Text style={styles.toggleSubtitle}>
                    Kontrol induk seluruh siaran push jarak jauh non-darurat.
                  </Text>
                </View>
                <Switch
                  value={systemNotificationsEnabled}
                  onValueChange={(val) => {
                    void triggerSelectionHaptic();
                    setSystemNotificationsEnabled(val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#C4B5FD' }}
                  thumbColor={
                    systemNotificationsEnabled
                      ? adminColors.softPurple
                      : '#F8FAFC'
                  }
                />
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleTextWrap}>
                  <Text style={styles.toggleTitle}>Push Artikel Edukasi Baru</Text>
                  <Text style={styles.toggleSubtitle}>
                    Kirim push otomatis saat Admin menerbitkan artikel edukasi baru.
                  </Text>
                </View>
                <Switch
                  value={educationPushEnabled}
                  disabled={!systemNotificationsEnabled}
                  onValueChange={(val) => {
                    void triggerSelectionHaptic();
                    setEducationPushEnabled(val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#C4B5FD' }}
                  thumbColor={
                    educationPushEnabled && systemNotificationsEnabled
                      ? adminColors.softPurple
                      : '#F8FAFC'
                  }
                />
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleTextWrap}>
                  <Text style={styles.toggleTitle}>Smart Daily Reminder Global</Text>
                  <Text style={styles.toggleSubtitle}>
                    Mengizinkan penjadwalan pengingat harian otomatis di aplikasi user.
                  </Text>
                </View>
                <Switch
                  value={smartReminderEnabled}
                  onValueChange={(val) => {
                    void triggerSelectionHaptic();
                    setSmartReminderEnabled(val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#C4B5FD' }}
                  thumbColor={
                    smartReminderEnabled ? adminColors.softPurple : '#F8FAFC'
                  }
                />
              </View>
            </View>

            {/* 3. Pengaturan Mode Simulasi SOS */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <View
                  style={[
                    styles.sectionIconWrap,
                    { backgroundColor: '#FFF1F2' },
                  ]}
                >
                  <Ionicons
                    name="radio-outline"
                    size={18}
                    color={adminColors.dangerRed}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitle}>Pengaturan Mode Simulasi SOS</Text>
                  <Text style={styles.sectionDesc}>
                    Memastikan keamanan operasional fitur Emergency SOS di seluruh perangkat.
                  </Text>
                </View>
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleTextWrap}>
                  <Text style={styles.toggleTitle}>
                    Paksa Mode Simulasi SOS Global
                  </Text>
                  <Text style={styles.toggleSubtitle}>
                    Jika aktif, seluruh tombol SOS pengguna dikunci ke Mode Pengujian aman (tanpa dialer & tanpa push nyata).
                  </Text>
                </View>
                <Switch
                  value={sosGlobalSimulationMode}
                  onValueChange={(val) => {
                    void triggerSelectionHaptic();
                    setSosGlobalSimulationMode(val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#FCA5A5' }}
                  thumbColor={
                    sosGlobalSimulationMode ? adminColors.dangerRed : '#F8FAFC'
                  }
                />
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleTextWrap}>
                  <Text style={styles.toggleTitle}>
                    Izinkan Push Notifikasi SOS Keluarga
                  </Text>
                  <Text style={styles.toggleSubtitle}>
                    Mengaktifkan pengiriman push antaranggota keluarga saat SOS aktif (jika mode simulasi nonaktif).
                  </Text>
                </View>
                <Switch
                  value={sosAllowFamilyPush}
                  disabled={sosGlobalSimulationMode}
                  onValueChange={(val) => {
                    void triggerSelectionHaptic();
                    setSosAllowFamilyPush(val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#FCA5A5' }}
                  thumbColor={
                    sosAllowFamilyPush && !sosGlobalSimulationMode
                      ? adminColors.dangerRed
                      : '#F8FAFC'
                  }
                />
              </View>
            </View>

            {/* Tombol Simpan */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Simpan Pengaturan Sistem"
              style={({ pressed }) => [
                styles.saveButton,
                isSaving && styles.saveButtonDisabled,
                pressed && !isSaving && { opacity: 0.88 },
              ]}
              onPress={() => {
                void handleSave();
              }}
              disabled={isSaving}
            >
              {isSaving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="save-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.saveButtonText}>Simpan Pengaturan</Text>
                </>
              )}
            </Pressable>

            {/* 4. Riwayat Audit Log */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <View
                  style={[
                    styles.sectionIconWrap,
                    { backgroundColor: '#F1F5F9' },
                  ]}
                >
                  <Ionicons
                    name="document-text-outline"
                    size={18}
                    color={adminColors.textSecondary}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitle}>Riwayat Audit Perubahan</Text>
                  <Text style={styles.sectionDesc}>
                    Tercatat otomatis pada tabel public.audit_logs setiap kali pengaturan diperbarui.
                  </Text>
                </View>
              </View>

              {auditLogs.length === 0 ? (
                <Text style={styles.auditMeta}>
                  Belum ada catatan perubahan pada public.audit_logs.
                </Text>
              ) : (
                auditLogs.map((log) => (
                  <View key={log.id} style={styles.auditItem}>
                    <Text style={styles.auditTitle}>
                      {log.action} • {formatAuditTime(log.createdAt)}
                    </Text>
                    <Text style={styles.auditMeta}>
                      Platform: {Platform.OS} • ID Log: {log.id.slice(0, 8)}
                    </Text>
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}
