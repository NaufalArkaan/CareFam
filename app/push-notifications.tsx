// RUBRIK: Modul 6 — Pendaftaran Token Push & Pengujian Push Jarak Jauh (Robi)

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../constants/theme';
import {
  AndroidChannelSetupResult,
  copyPushTokenToClipboardAsync,
  detectPushRuntimeEnvironment,
  ensureAndroidPushChannelAsync,
  getLastNotificationSummary,
  getPushPermissionSnapshotAsync,
  getWebNotificationCapability,
  NotificationArrivalSource,
  PUSH_NOTIFICATION_CHANNEL_ID,
  PushPermissionStatus,
  PushRegistrationResult,
  ReceivedNotificationSummary,
  registerForPushNotificationsAsync,
  resolveExpoProjectId,
  sendTestNotificationAsync,
  subscribeNotificationSummary,
  validatePushDevice,
} from '../services/pushNotificationService';
import { styles } from '../styles/userPushNotifications.styles';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSuccessHaptic,
  triggerWarningHaptic,
} from '../utils/haptics';

type PillTone = 'neutral' | 'success' | 'warning' | 'danger';

function getPermissionBadge(status: PushPermissionStatus): {
  label: string;
  tone: PillTone;
} {
  if (status === 'granted') return { label: 'Diizinkan', tone: 'success' };
  if (status === 'denied') return { label: 'Ditolak', tone: 'danger' };
  return { label: 'Belum Diminta', tone: 'neutral' };
}

function getSourceLabel(source: NotificationArrivalSource): string {
  if (source === 'foreground') return 'Foreground';
  if (source === 'background_tap') return 'Background';
  return 'Cold-Start';
}

function formatClock(isoString: string | null): string {
  if (!isoString) return '-';
  try {
    return new Date(isoString).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return isoString;
  }
}

interface StatusPillProps {
  label: string;
  tone: PillTone;
}

function StatusPill({ label, tone }: StatusPillProps) {
  return (
    <View
      style={[
        styles.pill,
        tone === 'success' && styles.pillSuccess,
        tone === 'warning' && styles.pillWarning,
        tone === 'danger' && styles.pillDanger,
      ]}
    >
      <Text
        style={[
          styles.pillText,
          tone === 'success' && styles.pillTextSuccess,
          tone === 'warning' && styles.pillTextWarning,
          tone === 'danger' && styles.pillTextDanger,
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

export default function PushNotificationsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const isAndroid = Platform.OS === 'android';
  const isIOS = Platform.OS === 'ios';
  const isWeb = Platform.OS === 'web';

  const runtime = detectPushRuntimeEnvironment();
  const device = validatePushDevice();
  const projectConfig = resolveExpoProjectId();
  const webCapability = getWebNotificationCapability();

  const [permissionStatus, setPermissionStatus] =
    useState<PushPermissionStatus>('undetermined');
  const [channelInfo, setChannelInfo] =
    useState<AndroidChannelSetupResult | null>(null);
  const [registration, setRegistration] =
    useState<PushRegistrationResult | null>(null);
  const [lastNotification, setLastNotification] =
    useState<ReceivedNotificationSummary | null>(() =>
      getLastNotificationSummary()
    );

  const [busyAction, setBusyAction] = useState<'register' | 'test' | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  // Periksa status izin & verifikasi Android Channel via API runtime saat layar dibuka
  const initializeState = useCallback(async () => {
    const [permSnapshot, androidChannel] = await Promise.all([
      getPushPermissionSnapshotAsync(),
      isAndroid ? ensureAndroidPushChannelAsync() : Promise.resolve(null),
    ]);
    setPermissionStatus(permSnapshot.status);
    if (androidChannel) {
      setChannelInfo(androidChannel);
    }
  }, [isAndroid]);

  useEffect(() => {
    void initializeState();
  }, [initializeState]);

  useEffect(() => {
    return subscribeNotificationSummary((summary) => {
      setLastNotification(summary);
    });
  }, []);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  const handleRegisterDevice = async () => {
    if (busyAction !== null) return;

    setBusyAction('register');
    setFeedback(null);
    setCopied(false);

    try {
      const result = await registerForPushNotificationsAsync({
        forceRefresh: registration?.status === 'registered',
      });
      setRegistration(result);
      setPermissionStatus(result.permissionStatus);
      if (isAndroid && result.channel) {
        setChannelInfo(result.channel);
      }

      if (result.status === 'registered') {
        setFeedback({ type: 'success', message: result.message });
        await triggerSuccessHaptic();
      } else {
        setFeedback({ type: 'error', message: result.message });
        if (
          result.status === 'unsupported_device' ||
          result.status === 'unsupported_runtime' ||
          result.status === 'permission_denied' ||
          result.status === 'missing_project_id'
        ) {
          await triggerWarningHaptic();
        } else {
          await triggerErrorHaptic();
        }
      }
    } catch {
      setFeedback({
        type: 'error',
        message: 'Registrasi perangkat gagal. Periksa koneksi lalu coba lagi.',
      });
      await triggerErrorHaptic();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyToken = async () => {
    const rawToken = registration?.token;
    if (!rawToken) return;

    const ok = await copyPushTokenToClipboardAsync(rawToken);
    if (ok) {
      setCopied(true);
      setFeedback({
        type: 'success',
        message: 'Token disalin ke clipboard.',
      });
      await triggerSuccessHaptic();
    } else {
      setFeedback({
        type: 'error',
        message: 'Gagal menyalin token ke clipboard.',
      });
      await triggerErrorHaptic();
    }
  };

  const handleSendTestNotification = async () => {
    if (busyAction !== null) return;

    setBusyAction('test');
    setFeedback(null);

    try {
      const result = await sendTestNotificationAsync();
      setPermissionStatus(result.permissionStatus);
      if (isAndroid && result.channel) {
        setChannelInfo(result.channel);
      }

      if (result.ok) {
        setFeedback({ type: 'success', message: result.message });
        await triggerSuccessHaptic();
      } else {
        setFeedback({ type: 'error', message: result.message });
        await triggerWarningHaptic();
      }
    } catch {
      setFeedback({
        type: 'error',
        message: 'Gagal mengirim notifikasi uji pada perangkat ini.',
      });
      await triggerErrorHaptic();
    } finally {
      setBusyAction(null);
    }
  };

  const hasToken =
    registration?.status === 'registered' &&
    Boolean(registration.token) &&
    Boolean(registration.maskedToken);

  const permBadge = getPermissionBadge(permissionStatus);
  const channelBadge: { label: string; tone: PillTone } = !channelInfo
    ? { label: 'Memeriksa', tone: 'neutral' }
    : channelInfo.configured
    ? { label: 'Aktif', tone: 'success' }
    : channelInfo.disabledInOs
    ? { label: 'Nonaktif', tone: 'warning' }
    : { label: 'Gagal', tone: 'danger' };

  const headerSubtitle = isAndroid
    ? 'Android • FCM'
    : isIOS
    ? 'iOS • APNs'
    : 'Web Browser';

  return (
    <View style={styles.container}>
      {/* Header CareFam dengan Safe Area agar tidak menimpa status bar / konten */}
      <View
        style={[
          styles.header,
          { paddingTop: Math.max(insets.top, 12) + 10 },
        ]}
      >
        <View style={styles.headerInner}>
          <View style={styles.headerTopRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              style={({ pressed }) => [
                styles.backButton,
                pressed && styles.pressed,
              ]}
              onPress={handleBack}
            >
              <Ionicons name="arrow-back" size={16} color="#FFFFFF" />
              <Text style={styles.backButtonText}>Kembali</Text>
            </Pressable>

            <View style={styles.envBadge}>
              <Ionicons
                name={
                  isAndroid
                    ? 'logo-android'
                    : isIOS
                    ? 'logo-apple'
                    : 'globe-outline'
                }
                size={13}
                color="#FFFFFF"
              />
              <Text style={styles.envBadgeText}>{runtime.label}</Text>
            </View>
          </View>

          <View>
            <Text style={styles.headerTitle}>Push Notification</Text>
            <Text style={styles.headerSubtitle}>{headerSubtitle}</Text>
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 16 },
        ]}
      >
        <View style={styles.contentWrap}>
          {/* Kartu 1: Status Sistem Terpadu (Dinamis per Platform) */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Status Perangkat</Text>
              <StatusPill
                label={hasToken ? 'Aktif' : 'Belum Terdaftar'}
                tone={hasToken ? 'success' : 'neutral'}
              />
            </View>

            <View>
              {/* Perangkat */}
              <View style={styles.statusRow}>
                <View style={styles.statusLeft}>
                  <View style={styles.iconBox}>
                    <Ionicons
                      name={isWeb ? 'laptop-outline' : 'phone-portrait-outline'}
                      size={18}
                      color={colors.primary}
                    />
                  </View>
                  <View style={styles.rowTextCol}>
                    <Text style={styles.rowLabel}>Perangkat</Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {device.deviceName}
                      {device.osVersion ? ` • OS ${device.osVersion}` : ''}
                    </Text>
                  </View>
                </View>
                <StatusPill
                  label={
                    isWeb
                      ? webCapability.supported
                        ? 'Tersedia'
                        : 'Terbatas'
                      : device.isSupported
                      ? 'Aktif'
                      : 'Emulator'
                  }
                  tone={
                    isWeb
                      ? webCapability.supported
                        ? 'success'
                        : 'warning'
                      : device.isSupported
                      ? 'success'
                      : 'danger'
                  }
                />
              </View>

              {/* Izin Notifikasi */}
              <View style={[styles.statusRow, isWeb && styles.statusRowLast]}>
                <View style={styles.statusLeft}>
                  <View style={styles.iconBox}>
                    <Ionicons
                      name="notifications-outline"
                      size={18}
                      color={colors.primary}
                    />
                  </View>
                  <View style={styles.rowTextCol}>
                    <Text style={styles.rowLabel}>Izin Notifikasi</Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {device.transportLabel}
                    </Text>
                  </View>
                </View>
                <StatusPill label={permBadge.label} tone={permBadge.tone} />
              </View>

              {/* Android Channel — HANYA tampil pada Android */}
              {isAndroid ? (
                <View style={styles.statusRow}>
                  <View style={styles.statusLeft}>
                    <View style={styles.iconBox}>
                      <Ionicons
                        name="layers-outline"
                        size={18}
                        color={colors.primary}
                      />
                    </View>
                    <View style={styles.rowTextCol}>
                      <Text style={styles.rowLabel}>Android Channel</Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {channelInfo?.errorDetail ??
                          PUSH_NOTIFICATION_CHANNEL_ID}
                      </Text>
                    </View>
                  </View>
                  <StatusPill
                    label={channelBadge.label}
                    tone={channelBadge.tone}
                  />
                </View>
              ) : null}

              {/* EAS Project ID — HANYA tampil pada Android & iOS */}
              {!isWeb ? (
                <View style={[styles.statusRow, styles.statusRowLast]}>
                  <View style={styles.statusLeft}>
                    <View style={styles.iconBox}>
                      <Ionicons
                        name="cloud-done-outline"
                        size={18}
                        color={colors.primary}
                      />
                    </View>
                    <View style={styles.rowTextCol}>
                      <Text style={styles.rowLabel}>EAS Project ID</Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {projectConfig.isConfigured
                          ? 'CareFam'
                          : 'Belum terkonfigurasi'}
                      </Text>
                    </View>
                  </View>
                  <StatusPill
                    label={projectConfig.isConfigured ? 'Tersedia' : 'Belum Ada'}
                    tone={projectConfig.isConfigured ? 'success' : 'warning'}
                  />
                </View>
              ) : null}
            </View>
          </View>

          {/* Kartu 2: Token & 3 Tombol Aksi Ringkas */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>
                {isWeb ? 'Kontrol Notifikasi' : 'Expo Push Token'}
              </Text>
              <StatusPill
                label={
                  isWeb
                    ? webCapability.supported
                      ? 'Tersedia'
                      : 'Terbatas'
                    : hasToken
                    ? 'Tersedia'
                    : 'Belum Terdaftar'
                }
                tone={
                  isWeb
                    ? webCapability.supported
                      ? 'success'
                      : 'warning'
                    : hasToken
                    ? 'success'
                    : 'neutral'
                }
              />
            </View>

            {hasToken && registration?.maskedToken ? (
              <View style={styles.tokenBox}>
                <Text style={styles.tokenText} selectable={false}>
                  {registration.maskedToken}
                </Text>
              </View>
            ) : null}

            {busyAction !== null ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.loadingText}>
                  {busyAction === 'register'
                    ? 'Mendaftarkan perangkat...'
                    : 'Mengirim notifikasi uji...'}
                </Text>
              </View>
            ) : null}

            {feedback ? (
              <View
                style={[
                  styles.feedbackBox,
                  feedback.type === 'error'
                    ? styles.feedbackError
                    : styles.feedbackSuccess,
                ]}
              >
                <Ionicons
                  name={
                    feedback.type === 'error'
                      ? 'alert-circle-outline'
                      : 'checkmark-circle-outline'
                  }
                  size={18}
                  color={feedback.type === 'error' ? '#B91C1C' : '#047857'}
                />
                <Text
                  style={
                    feedback.type === 'error'
                      ? styles.feedbackTextError
                      : styles.feedbackTextSuccess
                  }
                >
                  {feedback.message}
                </Text>
              </View>
            ) : null}

            {/* Tombol 1: Daftarkan Perangkat */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Daftarkan Perangkat"
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && busyAction === null && styles.pressed,
                busyAction !== null && { opacity: 0.65 },
              ]}
              disabled={busyAction !== null}
              onPress={() => {
                void handleRegisterDevice();
              }}
            >
              <Ionicons name="key-outline" size={18} color="#FFFFFF" />
              <Text style={styles.primaryButtonText}>Daftarkan Perangkat</Text>
            </Pressable>

            {/* Tombol 2 & 3: Salin Token + Kirim Notifikasi Uji */}
            <View style={styles.secondaryActionsRow}>
              {!isWeb ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Salin Token"
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    !hasToken && styles.secondaryButtonDisabled,
                    pressed && hasToken && styles.pressed,
                  ]}
                  disabled={!hasToken}
                  onPress={() => {
                    void handleCopyToken();
                  }}
                >
                  <Ionicons
                    name={copied ? 'checkmark' : 'copy-outline'}
                    size={16}
                    color={hasToken ? colors.primary : '#94A3B8'}
                  />
                  <Text
                    style={[
                      styles.secondaryButtonText,
                      !hasToken && styles.secondaryButtonTextDisabled,
                    ]}
                  >
                    {copied ? 'Disalin' : 'Salin Token'}
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kirim Notifikasi Uji"
                style={({ pressed }) => [
                  styles.secondaryButton,
                  busyAction !== null && styles.secondaryButtonDisabled,
                  pressed && busyAction === null && styles.pressed,
                ]}
                disabled={busyAction !== null}
                onPress={() => {
                  void handleSendTestNotification();
                }}
              >
                <Ionicons
                  name="paper-plane-outline"
                  size={16}
                  color={busyAction === null ? colors.primary : '#94A3B8'}
                />
                <Text
                  style={[
                    styles.secondaryButtonText,
                    busyAction !== null && styles.secondaryButtonTextDisabled,
                  ]}
                >
                  Kirim Notifikasi Uji
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Kartu 3 (Kondisional): Notifikasi Terakhir yang Benar-Benar Diterima */}
          {!isWeb && lastNotification ? (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>Notifikasi Terakhir</Text>
                <StatusPill
                  label={getSourceLabel(lastNotification.source)}
                  tone="success"
                />
              </View>
              <Text style={styles.notifTitle}>{lastNotification.title}</Text>
              <Text style={styles.notifBody}>{lastNotification.body}</Text>
              <Text style={styles.notifMeta}>
                {formatClock(lastNotification.receivedAt)}
                {lastNotification.targetRoute
                  ? ` • ${lastNotification.targetRoute}`
                  : ''}
              </Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
