// RUBRIK: Modul 6 — Pemberitahuan Lokal & Terjadwal (Naufal)

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Header } from '../components/common/Header';
import { PrimaryButton } from '../components/common/PrimaryButton';
import { colors } from '../constants/theme';
import {
  cancelLocalNotificationById,
  ensureNotificationPermissionAsync,
  getNotificationPermissionStateAsync,
  isNotificationStillScheduledAsync,
  NotificationPermissionState,
  ReminderCategory,
  ReminderTargetScreen,
  scheduleDelayedLocalNotification,
  sendInstantLocalNotification,
} from '../services/localNotificationService';
import { styles } from '../styles/userHealthReminder.styles';

interface ReminderPreset {
  id: ReminderCategory;
  label: string;
  title: string;
  body: string;
  screen: ReminderTargetScreen;
}

interface ActiveScheduledReminder {
  id: string;
  title: string;
  category: ReminderCategory;
  delaySeconds: number;
  scheduledForTimestamp: number;
}

const REMINDER_PRESETS: readonly ReminderPreset[] = [
  {
    id: 'medical_review',
    label: 'Tinjau Rekam Medis',
    title: 'Pengingat Tinjau Rekam Medis',
    body: 'Waktunya meninjau kembali dokumen pemeriksaan dan tindak lanjut kesehatan keluarga di CareFam.',
    screen: 'medical-records',
  },
  {
    id: 'medication_check',
    label: 'Cek Jadwal Minum Obat',
    title: 'Pengingat Jadwal Kesehatan',
    body: 'Pastikan jadwal konsumsi obat dan pemantauan rutin keluarga hari ini sudah tercatat.',
    screen: 'health-reminder',
  },
  {
    id: 'family_checkup',
    label: 'Perbarui Data Keluarga',
    title: 'Pengingat Profil Keluarga',
    body: 'Periksa kembali profil anggota keluarga dan kontak darurat agar selalu mutakhir.',
    screen: 'family',
  },
];

const DELAY_OPTIONS_SECONDS: readonly number[] = [5, 10, 30, 60];

function getPermissionLabel(status: NotificationPermissionState): string {
  if (status === 'granted') {
    return 'Diizinkan';
  }
  if (status === 'denied') {
    return 'Izin Ditolak';
  }
  return 'Belum Diminta';
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return 'Terjadi kesalahan saat memproses notifikasi lokal.';
}

function formatClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const seconds = date.getSeconds().toString().padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

export default function HealthReminderScreen() {
  const router = useRouter();

  const [permissionState, setPermissionState] =
    useState<NotificationPermissionState>('undetermined');
  const [selectedPresetId, setSelectedPresetId] =
    useState<ReminderCategory>('medical_review');
  const [selectedDelaySeconds, setSelectedDelaySeconds] = useState<number>(10);

  // CHECKPOINT 3: Penyimpanan string ID hasil scheduleNotificationAsync
  const [activeScheduled, setActiveScheduled] =
    useState<ActiveScheduledReminder | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [lastInstantId, setLastInstantId] = useState<string | null>(null);

  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isProcessingRef = useRef<boolean>(false);

  const selectedPreset =
    REMINDER_PRESETS.find((item) => item.id === selectedPresetId) ??
    REMINDER_PRESETS[0];

  // Memeriksa status izin eksisting secara pasif (tanpa memunculkan popup otomatis)
  const refreshPermissionState = useCallback(async () => {
    try {
      const result = await getNotificationPermissionStateAsync();
      setPermissionState(result.status);
    } catch {
      // Abaikan kegagalan pembacaan status awal
    }
  }, []);

  useEffect(() => {
    void refreshPermissionState();
  }, [refreshPermissionState]);

  // Countdown lokal untuk memantau pengingat terjadwal yang masih aktif
  useEffect(() => {
    if (!activeScheduled) {
      setRemainingSeconds(0);
      return;
    }

    const updateRemaining = () => {
      const diffMs = activeScheduled.scheduledForTimestamp - Date.now();
      const nextSeconds = Math.max(0, Math.ceil(diffMs / 1000));
      setRemainingSeconds(nextSeconds);

      if (nextSeconds <= 0) {
        setActiveScheduled(null);
        setStatusMessage(
          `Waktu jadwal untuk "${activeScheduled.title}" (ID: ${activeScheduled.id}) telah tiba.`
        );
      }
    };

    updateRemaining();
    const intervalId = setInterval(updateRemaining, 1000);

    return () => {
      clearInterval(intervalId);
    };
  }, [activeScheduled]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  /**
   * Memastikan izin notifikasi tersedia sebelum menjadwalkan notifikasi lokal.
   * Tidak meminta izin berulang bila sudah ditolak permanen.
   */
  const verifyPermissionBeforeSchedule = async (): Promise<boolean> => {
    const result = await ensureNotificationPermissionAsync();
    setPermissionState(result.status);

    if (!result.granted) {
      const deniedMsg = result.canAskAgain
        ? 'Izin notifikasi ditolak. Aktifkan izin notifikasi untuk menampilkan pengingat lokal CareFam.'
        : 'Izin notifikasi ditolak secara permanen. Aktifkan izin notifikasi CareFam melalui Pengaturan perangkat.';
      setErrorMessage(deniedMsg);
      return false;
    }

    return true;
  };

  /**
   * CHECKPOINT 2: Memicu notifikasi lokal instan (trigger: null).
   */
  const handleSendInstantNotification = async () => {
    if (isProcessingRef.current) return;

    isProcessingRef.current = true;
    setIsProcessing(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const allowed = await verifyPermissionBeforeSchedule();
      if (!allowed) return;

      const notificationId = await sendInstantLocalNotification({
        title: selectedPreset.title,
        body: selectedPreset.body,
        category: selectedPreset.id,
        screen: selectedPreset.screen,
      });

      setLastInstantId(notificationId);
      setStatusMessage(
        `Notifikasi lokal instan "${selectedPreset.title}" berhasil dipicu (ID: ${notificationId}).`
      );
    } catch (err: unknown) {
      setErrorMessage(formatErrorMessage(err));
    } finally {
      isProcessingRef.current = false;
      setIsProcessing(false);
    }
  };

  /**
   * CHECKPOINT 2 & 3: Menjadwalkan notifikasi lokal tertunda (TIME_INTERVAL),
   * menyimpan string ID hasil scheduleNotificationAsync, serta mencegah jadwal duplikat.
   */
  const handleScheduleDelayedNotification = async () => {
    if (isProcessingRef.current) return;

    isProcessingRef.current = true;
    setIsProcessing(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      // Pencegahan jadwal duplikat jika masih ada jadwal aktif yang belum terkirim/dibatalkan
      if (activeScheduled) {
        const stillPending = await isNotificationStillScheduledAsync(
          activeScheduled.id
        );
        if (stillPending) {
          setErrorMessage(
            `Masih ada pengingat terjadwal aktif (ID: ${activeScheduled.id}). Batalkan jadwal aktif terlebih dahulu untuk menghindari jadwal duplikat.`
          );
          return;
        }
        setActiveScheduled(null);
      }

      const allowed = await verifyPermissionBeforeSchedule();
      if (!allowed) return;

      const notificationId = await scheduleDelayedLocalNotification(
        {
          title: selectedPreset.title,
          body: selectedPreset.body,
          category: selectedPreset.id,
          screen: selectedPreset.screen,
        },
        selectedDelaySeconds
      );

      const targetTimestamp = Date.now() + selectedDelaySeconds * 1000;
      setActiveScheduled({
        id: notificationId,
        title: selectedPreset.title,
        category: selectedPreset.id,
        delaySeconds: selectedDelaySeconds,
        scheduledForTimestamp: targetTimestamp,
      });
      setRemainingSeconds(selectedDelaySeconds);

      setStatusMessage(
        `Pengingat "${selectedPreset.title}" dijadwalkan dalam ${selectedDelaySeconds} detik (ID tersimpan: ${notificationId}).`
      );
    } catch (err: unknown) {
      setErrorMessage(formatErrorMessage(err));
    } finally {
      isProcessingRef.current = false;
      setIsProcessing(false);
    }
  };

  /**
   * CHECKPOINT 3: Membatalkan pengingat terjadwal secara spesifik berdasarkan ID
   * menggunakan cancelScheduledNotificationAsync(id) tanpa menghapus notifikasi lain.
   */
  const handleCancelScheduledNotification = async () => {
    if (isProcessingRef.current || !activeScheduled) return;

    const targetId = activeScheduled.id;
    const targetTitle = activeScheduled.title;

    isProcessingRef.current = true;
    setIsProcessing(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      await cancelLocalNotificationById(targetId);
      setActiveScheduled(null);
      setRemainingSeconds(0);
      setStatusMessage(
        `Pengingat "${targetTitle}" dengan ID ${targetId} berhasil dibatalkan. Notifikasi lain milik pengguna tidak dihapus.`
      );
    } catch (err: unknown) {
      setErrorMessage(formatErrorMessage(err));
    } finally {
      isProcessingRef.current = false;
      setIsProcessing(false);
    }
  };

  const isGranted = permissionState === 'granted';
  const isDenied = permissionState === 'denied';
  const hasActiveSchedule = activeScheduled !== null && remainingSeconds > 0;

  return (
    <View style={styles.container}>
      <Header
        title="Pengingat Kesehatan"
        subtitle="Pemberitahuan lokal & terjadwal CareFam"
        backgroundColor={colors.primary}
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Navigasi Kembali */}
        <View style={styles.navigationBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali ke Dashboard"
            style={styles.backButton}
            onPress={handleBack}
          >
            <Text style={styles.backButtonText}>← Kembali ke Dashboard</Text>
          </Pressable>

          <View style={styles.localTag}>
            <Text style={styles.localTagText}>Notifikasi Lokal</Text>
          </View>
        </View>

        {/* Penjelasan Singkat Lokal vs Push */}
        <View style={styles.infoBanner}>
          <Text style={styles.infoBannerTitle}>
            ⏰ Pemberitahuan Lokal Perangkat
          </Text>
          <Text style={styles.infoBannerText}>
            Pengingat ini dijadwalkan langsung di perangkat menggunakan
            expo-notifications (bukan push jarak jauh dari server) sehingga
            tetap dapat berbunyi sesuai waktu meski tanpa koneksi internet.
          </Text>
        </View>

        {/* Status Izin Notifikasi */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>Status Izin Notifikasi</Text>
            <View
              style={[
                styles.permissionBadge,
                isGranted && styles.permissionBadgeGranted,
                isDenied && styles.permissionBadgeDenied,
              ]}
            >
              <Text
                style={[
                  styles.permissionBadgeText,
                  isGranted && styles.permissionBadgeTextGranted,
                  isDenied && styles.permissionBadgeTextDenied,
                ]}
              >
                {getPermissionLabel(permissionState)}
              </Text>
            </View>
          </View>
          <Text style={[styles.cardSubtitle, { marginBottom: 0 }]}>
            Izin hanya diminta saat Anda pertama kali memicu atau menjadwalkan
            pengingat.
          </Text>
        </View>

        {/* Indikator Loading & Feedback Status/Error */}
        {isProcessing ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingText}>
              Memproses jadwal notifikasi lokal...
            </Text>
          </View>
        ) : null}

        {errorMessage ? (
          <View style={styles.statusErrorBox}>
            <Text style={styles.statusErrorTitle}>Perhatian</Text>
            <Text style={styles.statusErrorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {statusMessage ? (
          <View style={styles.statusSuccessBox}>
            <Text style={styles.statusSuccessTitle}>Status Jadwal</Text>
            <Text style={styles.statusSuccessText}>{statusMessage}</Text>
          </View>
        ) : null}

        {/* CHECKPOINT 3: Kartu Pengingat Terjadwal Aktif + ID + Pembatalan Spesifik */}
        {hasActiveSchedule && activeScheduled ? (
          <View style={styles.activeScheduleCard}>
            <View style={styles.activeScheduleHeader}>
              <Text style={styles.activeScheduleTitle}>
                ⏳ Pengingat Terjadwal Aktif
              </Text>
              <View style={styles.countdownPill}>
                <Text style={styles.countdownPillText}>
                  {remainingSeconds} dtk lagi
                </Text>
              </View>
            </View>

            <View style={styles.scheduleMetaBox}>
              <View style={styles.scheduleMetaRow}>
                <Text style={styles.scheduleMetaLabel}>Topik</Text>
                <Text style={styles.scheduleMetaValue}>
                  {activeScheduled.title}
                </Text>
              </View>
              <View style={styles.scheduleMetaRow}>
                <Text style={styles.scheduleMetaLabel}>Notification ID</Text>
                <Text
                  style={styles.scheduleMetaValue}
                  numberOfLines={2}
                  ellipsizeMode="middle"
                >
                  {activeScheduled.id}
                </Text>
              </View>
              <View style={styles.scheduleMetaRow}>
                <Text style={styles.scheduleMetaLabel}>Perkiraan Muncul</Text>
                <Text style={styles.scheduleMetaValue}>
                  {formatClockTime(activeScheduled.scheduledForTimestamp)} (
                  {activeScheduled.delaySeconds} detik)
                </Text>
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Batalkan Pengingat Terjadwal Berdasarkan ID"
              disabled={isProcessing}
              style={[
                styles.cancelScheduleButton,
                isProcessing && styles.actionButtonDisabled,
              ]}
              onPress={() => {
                void handleCancelScheduledNotification();
              }}
            >
              <Text style={styles.cancelScheduleButtonText}>
                {isProcessing
                  ? 'Membatalkan...'
                  : '✕ Batalkan Pengingat Terjadwal Ini'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Pilih Topik Pengingat CareFam */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>1. Pilih Topik Pengingat</Text>
          <Text style={styles.cardSubtitle}>
            Konten pengingat dirancang umum tanpa memuat data pribadi sensitif.
          </Text>

          <View style={styles.presetList}>
            {REMINDER_PRESETS.map((preset) => {
              const selected = preset.id === selectedPresetId;
              return (
                <Pressable
                  key={preset.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Pilih topik ${preset.label}`}
                  disabled={isProcessing}
                  style={[
                    styles.presetItem,
                    selected && styles.presetItemSelected,
                  ]}
                  onPress={() => setSelectedPresetId(preset.id)}
                >
                  <Text
                    style={[
                      styles.presetTitle,
                      selected && styles.presetTitleSelected,
                    ]}
                  >
                    {selected ? '● ' : '○ '}
                    {preset.label}
                  </Text>
                  <Text style={styles.presetBody}>{preset.body}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Aksi Notifikasi Instan */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>2. Notifikasi Lokal Instan</Text>
          <Text style={styles.cardSubtitle}>
            Menguji tampilan banner & suara foreground handler secara langsung
            tanpa jeda waktu.
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kirim Notifikasi Lokal Instan"
            disabled={isProcessing}
            style={[
              styles.secondaryActionButton,
              isProcessing && styles.actionButtonDisabled,
            ]}
            onPress={() => {
              void handleSendInstantNotification();
            }}
          >
            <Text style={styles.secondaryActionButtonText}>
              {isProcessing ? 'Memproses...' : '🔔 Kirim Notifikasi Instan'}
            </Text>
          </Pressable>

          {lastInstantId ? (
            <Text style={styles.instantMetaText}>
              ID notifikasi instan terakhir: {lastInstantId}
            </Text>
          ) : null}
        </View>

        {/* Aksi Notifikasi Tertunda (Terjadwal) */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            3. Notifikasi Terjadwal (Tertunda)
          </Text>
          <Text style={styles.cardSubtitle}>
            Pilih jeda waktu lalu jadwalkan pengingat lokal menggunakan
            TIME_INTERVAL trigger.
          </Text>

          <Text style={styles.sectionLabel}>Pilih Jeda Waktu:</Text>
          <View style={styles.delayRow}>
            {DELAY_OPTIONS_SECONDS.map((seconds) => {
              const isSelected = selectedDelaySeconds === seconds;
              return (
                <Pressable
                  key={seconds}
                  accessibilityRole="button"
                  accessibilityLabel={`Pilih jeda ${seconds} detik`}
                  disabled={isProcessing || hasActiveSchedule}
                  style={[
                    styles.delayChip,
                    isSelected && styles.delayChipSelected,
                    hasActiveSchedule && styles.actionButtonDisabled,
                  ]}
                  onPress={() => setSelectedDelaySeconds(seconds)}
                >
                  <Text
                    style={[
                      styles.delayChipText,
                      isSelected && styles.delayChipTextSelected,
                    ]}
                  >
                    {seconds} detik
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <PrimaryButton
            label={
              isProcessing
                ? 'Menjadwalkan...'
                : hasActiveSchedule
                  ? `⏳ Jadwal Aktif (${remainingSeconds} dtk)`
                  : `⏰ Jadwalkan (${selectedDelaySeconds} detik)`
            }
            disabled={isProcessing || hasActiveSchedule}
            onPress={() => {
              void handleScheduleDelayedNotification();
            }}
            style={[
              styles.actionButton,
              (isProcessing || hasActiveSchedule) &&
                styles.actionButtonDisabled,
            ]}
          />

          {hasActiveSchedule ? (
            <Text style={styles.duplicateHintText}>
              Penjadwalan baru dikunci sementara selama pengingat aktif masih
              berjalan untuk mencegah jadwal duplikat. Batalkan jadwal aktif di
              atas jika ingin menjadwalkan ulang.
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
