import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExactTimePicker } from '../components/common/ExactTimePicker';
import { useAuth } from '../context/AuthContext';
import {
  getUserHealthReminders,
  loadUserNotificationPreferences,
  saveUserNotificationPreferences,
} from '../services/healthReminderService';
import {
  cancelDailyTestNotificationAsync,
  cancelLocalNotificationById,
  ensureNotificationPermissionAsync,
  getNotificationPermissionStateAsync,
  getTestDailyNotificationId,
  isNotificationStillScheduledAsync,
  NotificationPermissionState,
  ReminderCategory,
  scheduleDailyTestNotificationAsync,
  scheduleDelayedLocalNotification,
  sendInstantLocalNotification,
  syncSmartDailyRemindersAsync,
} from '../services/localNotificationService';
import {
  notifSettingsColors,
  styles,
} from '../styles/notificationSettings.styles';
import {
  DEFAULT_USER_NOTIFICATION_PREFERENCES,
  HealthReminderItem,
  UserNotificationPreferences,
} from '../types/healthReminder';
import {
  triggerLightImpact,
  triggerSelectionHaptic,
} from '../utils/haptics';

type EditableSmartTimeKey =
  | 'morning'
  | 'dailyCheck'
  | 'evening'
  | 'weekly';

interface TestPreset {
  id: ReminderCategory;
  label: string;
  title: string;
  body: string;
  screen: 'medical-records' | 'health-reminder' | 'family';
}

const TEST_PRESETS: readonly TestPreset[] = [
  {
    id: 'medical_review',
    label: 'Tinjau Rekam Medis',
    title: 'Pengingat Tinjau Rekam Medis',
    body: 'Waktunya meninjau kembali dokumen pemeriksaan keluarga di CareFam.',
    screen: 'medical-records',
  },
  {
    id: 'medication_check',
    label: 'Jadwal Minum Obat',
    title: 'Pengingat Jadwal Kesehatan',
    body: 'Pastikan jadwal konsumsi obat keluarga hari ini sudah tercatat.',
    screen: 'health-reminder',
  },
  {
    id: 'family_checkup',
    label: 'Data Keluarga',
    title: 'Pengingat Profil Keluarga',
    body: 'Periksa kembali profil anggota keluarga dan kontak darurat Anda.',
    screen: 'family',
  },
];

const DELAY_OPTIONS = [5, 10, 30, 60] as const;

function formatHHMM(hour: number, minute: number): string {
  return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
}

function getPermissionLabel(status: NotificationPermissionState): string {
  if (status === 'granted') return 'Diizinkan';
  if (status === 'denied') return 'Ditolak';
  return 'Belum Diminta';
}

export default function NotificationSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const activeUserId = user?.id ?? '';
  const userDisplayName =
    (user?.user_metadata?.full_name as string | undefined) ||
    (user?.user_metadata?.callsign as string | undefined) ||
    'Keluarga';

  const [prefs, setPrefs] = useState<UserNotificationPreferences>(
    DEFAULT_USER_NOTIFICATION_PREFERENCES
  );
  const [reminders, setReminders] = useState<HealthReminderItem[]>([]);
  const [permissionState, setPermissionState] =
    useState<NotificationPermissionState>('undetermined');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);

  // Modal edit jam Smart Daily Reminder
  const [editingTimeKey, setEditingTimeKey] =
    useState<EditableSmartTimeKey | null>(null);
  const [pickerHour, setPickerHour] = useState<number>(7);
  const [pickerMinute, setPickerMinute] = useState<number>(0);

  // State Pengujian Notifikasi (Praktikum & UAP)
  const [selectedPresetId, setSelectedPresetId] =
    useState<ReminderCategory>('medical_review');
  const [selectedDelay, setSelectedDelay] = useState<number>(10);
  const [lastInstantId, setLastInstantId] = useState<string | null>(null);
  const [activeDelayed, setActiveDelayed] = useState<{
    id: string;
    title: string;
    targetTimestamp: number;
  } | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const [dailyTestHour, setDailyTestHour] = useState<number>(8);
  const [dailyTestMinute, setDailyTestMinute] = useState<number>(0);
  const [isDailyTestScheduled, setIsDailyTestScheduled] =
    useState<boolean>(false);
  const [isTestBusy, setIsTestBusy] = useState<boolean>(false);

  const isBusyRef = useRef<boolean>(false);

  const selectedPreset =
    TEST_PRESETS.find((item) => item.id === selectedPresetId) ??
    TEST_PRESETS[0];

  const loadSettings = useCallback(async () => {
    setIsLoading(true);
    try {
      const [loadedPrefs, loadedReminders, perm, hasDailyTest] =
        await Promise.all([
          activeUserId
            ? loadUserNotificationPreferences(activeUserId)
            : Promise.resolve({ ...DEFAULT_USER_NOTIFICATION_PREFERENCES }),
          activeUserId
            ? getUserHealthReminders(activeUserId)
            : Promise.resolve([] as HealthReminderItem[]),
          getNotificationPermissionStateAsync(),
          activeUserId
            ? isNotificationStillScheduledAsync(
                getTestDailyNotificationId(activeUserId)
              )
            : Promise.resolve(false),
        ]);

      setPrefs(loadedPrefs);
      setReminders(loadedReminders);
      setPermissionState(perm.status);
      setIsDailyTestScheduled(hasDailyTest);
    } finally {
      setIsLoading(false);
    }
  }, [activeUserId]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (!activeDelayed) {
      setRemainingSeconds(0);
      return;
    }

    const tick = () => {
      const left = Math.max(
        0,
        Math.ceil((activeDelayed.targetTimestamp - Date.now()) / 1000)
      );
      setRemainingSeconds(left);
      if (left <= 0) {
        setActiveDelayed(null);
        setFeedback({
          type: 'info',
          text: `Notifikasi terjadwal "${activeDelayed.title}" telah tiba.`,
        });
      }
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [activeDelayed]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/health-reminder');
    }
  };

  const applyPreferencesUpdate = async (
    nextPrefs: UserNotificationPreferences,
    requestPermission = false
  ) => {
    if (!activeUserId) return;

    const saved = await saveUserNotificationPreferences(activeUserId, nextPrefs);
    setPrefs(saved);

    const syncRes = await syncSmartDailyRemindersAsync({
      userId: activeUserId,
      displayName: userDisplayName,
      preferences: saved,
      reminders,
      requestPermission,
    });

    const perm = await getNotificationPermissionStateAsync();
    setPermissionState(perm.status);

    if (requestPermission && !syncRes.granted) {
      setFeedback({
        type: 'error',
        text: 'Pengaturan tersimpan, namun izin notifikasi perangkat belum diberikan.',
      });
    } else {
      setFeedback({
        type: 'info',
        text: 'Pengaturan notifikasi tersimpan dan disinkronkan.',
      });
    }
  };

  const openTimeEditor = (key: EditableSmartTimeKey) => {
    void triggerSelectionHaptic();
    if (key === 'morning') {
      setPickerHour(prefs.morningCheckinHour);
      setPickerMinute(prefs.morningCheckinMinute);
    } else if (key === 'dailyCheck') {
      setPickerHour(prefs.dailyCheckHour);
      setPickerMinute(prefs.dailyCheckMinute);
    } else if (key === 'evening') {
      setPickerHour(prefs.eveningReminderHour);
      setPickerMinute(prefs.eveningReminderMinute);
    } else {
      setPickerHour(prefs.weeklyCheckinHour);
      setPickerMinute(prefs.weeklyCheckinMinute);
    }
    setEditingTimeKey(key);
  };

  const saveEditedTime = async () => {
    if (!editingTimeKey) return;
    const nextPrefs: UserNotificationPreferences = { ...prefs };

    if (editingTimeKey === 'morning') {
      nextPrefs.morningCheckinHour = pickerHour;
      nextPrefs.morningCheckinMinute = pickerMinute;
    } else if (editingTimeKey === 'dailyCheck') {
      nextPrefs.dailyCheckHour = pickerHour;
      nextPrefs.dailyCheckMinute = pickerMinute;
    } else if (editingTimeKey === 'evening') {
      nextPrefs.eveningReminderHour = pickerHour;
      nextPrefs.eveningReminderMinute = pickerMinute;
    } else {
      nextPrefs.weeklyCheckinHour = pickerHour;
      nextPrefs.weeklyCheckinMinute = pickerMinute;
    }

    setEditingTimeKey(null);
    await applyPreferencesUpdate(nextPrefs, true);
  };

  // ===== HANDLER PENGUJIAN NOTIFIKASI (PRAKTIKUM & UAP) =====

  const handleRequestPermission = async () => {
    const result = await ensureNotificationPermissionAsync();
    setPermissionState(result.status);
    setFeedback({
      type: result.granted ? 'info' : 'error',
      text: result.granted
        ? 'Izin notifikasi perangkat diberikan.'
        : result.canAskAgain
          ? 'Izin notifikasi ditolak.'
          : 'Izin notifikasi ditolak permanen. Aktifkan di Pengaturan perangkat.',
    });
  };

  const handleSendInstantTest = async () => {
    if (isBusyRef.current) return;
    isBusyRef.current = true;
    setIsTestBusy(true);
    setFeedback(null);

    try {
      const perm = await ensureNotificationPermissionAsync();
      setPermissionState(perm.status);
      if (!perm.granted) {
        setFeedback({
          type: 'error',
          text: 'Izin notifikasi belum diberikan.',
        });
        return;
      }

      const id = await sendInstantLocalNotification({
        title: selectedPreset.title,
        body: selectedPreset.body,
        category: selectedPreset.id,
        screen: selectedPreset.screen,
      });
      setLastInstantId(id);
      setFeedback({
        type: 'info',
        text: `Notifikasi lokal instan terkirim (ID: ${id}).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Gagal mengirim notifikasi uji.',
      });
    } finally {
      isBusyRef.current = false;
      setIsTestBusy(false);
    }
  };

  const handleScheduleDelayedTest = async () => {
    if (isBusyRef.current) return;
    isBusyRef.current = true;
    setIsTestBusy(true);
    setFeedback(null);

    try {
      if (activeDelayed) {
        const stillPending = await isNotificationStillScheduledAsync(
          activeDelayed.id
        );
        if (stillPending) {
          setFeedback({
            type: 'error',
            text: 'Batalkan jadwal uji aktif terlebih dahulu agar tidak duplikat.',
          });
          return;
        }
        setActiveDelayed(null);
      }

      const perm = await ensureNotificationPermissionAsync();
      setPermissionState(perm.status);
      if (!perm.granted) {
        setFeedback({
          type: 'error',
          text: 'Izin notifikasi belum diberikan.',
        });
        return;
      }

      const id = await scheduleDelayedLocalNotification(
        {
          title: selectedPreset.title,
          body: selectedPreset.body,
          category: selectedPreset.id,
          screen: selectedPreset.screen,
        },
        selectedDelay,
        activeUserId
      );

      setActiveDelayed({
        id,
        title: selectedPreset.title,
        targetTimestamp: Date.now() + selectedDelay * 1000,
      });
      setRemainingSeconds(selectedDelay);
      setFeedback({
        type: 'info',
        text: `Notifikasi uji dijadwalkan dalam ${selectedDelay} detik (ID: ${id}).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal menjadwalkan notifikasi tertunda.',
      });
    } finally {
      isBusyRef.current = false;
      setIsTestBusy(false);
    }
  };

  const handleCancelDelayedTest = async () => {
    if (!activeDelayed || isBusyRef.current) return;
    isBusyRef.current = true;
    setIsTestBusy(true);
    try {
      await cancelLocalNotificationById(activeDelayed.id);
      setActiveDelayed(null);
      setRemainingSeconds(0);
      setFeedback({
        type: 'info',
        text: 'Jadwal notifikasi tertunda dibatalkan secara spesifik.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Gagal membatalkan jadwal uji.',
      });
    } finally {
      isBusyRef.current = false;
      setIsTestBusy(false);
    }
  };

  const handleScheduleDailyTest = async () => {
    if (!activeUserId || isBusyRef.current) return;
    isBusyRef.current = true;
    setIsTestBusy(true);
    setFeedback(null);

    try {
      const perm = await ensureNotificationPermissionAsync();
      setPermissionState(perm.status);
      if (!perm.granted) {
        setFeedback({
          type: 'error',
          text: 'Izin notifikasi belum diberikan.',
        });
        return;
      }

      await scheduleDailyTestNotificationAsync(
        activeUserId,
        dailyTestHour,
        dailyTestMinute
      );
      setIsDailyTestScheduled(true);
      setFeedback({
        type: 'info',
        text: `Pengujian notifikasi harian dijadwalkan pukul ${formatHHMM(dailyTestHour, dailyTestMinute)}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal menjadwalkan pengujian harian.',
      });
    } finally {
      isBusyRef.current = false;
      setIsTestBusy(false);
    }
  };

  const handleCancelDailyTest = async () => {
    if (!activeUserId || isBusyRef.current) return;
    isBusyRef.current = true;
    setIsTestBusy(true);
    try {
      await cancelDailyTestNotificationAsync(activeUserId);
      setIsDailyTestScheduled(false);
      setFeedback({
        type: 'info',
        text: 'Pengujian notifikasi harian dibatalkan.',
      });
    } finally {
      isBusyRef.current = false;
      setIsTestBusy(false);
    }
  };

  const isGranted = permissionState === 'granted';
  const isDenied = permissionState === 'denied';
  const hasActiveDelayed = activeDelayed !== null && remainingSeconds > 0;

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={['#CFE4FA', '#E5F0FC', '#F7FAFE']}
        locations={[0, 0.58, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          styles.headerOuter,
          { paddingTop: Math.max(insets.top + 10, 18) },
        ]}
      >
        <View pointerEvents="none" style={styles.orbTopRight} />
        <View style={styles.headerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali"
            onPress={handleBack}
            style={styles.backBtn}
          >
            <Ionicons
              name="chevron-back"
              size={20}
              color={notifSettingsColors.primary}
            />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Pengaturan Notifikasi</Text>
            <Text style={styles.headerSubtitle}>
              Smart Daily Reminder, sistem, & pengujian
            </Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 32, 40) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <ActivityIndicator
            size="small"
            color={notifSettingsColors.secondary}
          />
        ) : null}

        {feedback ? (
          <View
            style={[
              styles.feedbackBox,
              feedback.type === 'error' && styles.feedbackBoxError,
            ]}
          >
            <Ionicons
              name={
                feedback.type === 'error'
                  ? 'alert-circle-outline'
                  : 'checkmark-circle-outline'
              }
              size={16}
              color={
                feedback.type === 'error'
                  ? notifSettingsColors.danger
                  : notifSettingsColors.secondary
              }
            />
            <Text
              style={[
                styles.feedbackText,
                feedback.type === 'error' && styles.feedbackTextError,
              ]}
            >
              {feedback.text}
            </Text>
          </View>
        ) : null}

        {/* SECTION 1: CAREFAM SMART DAILY REMINDER */}
        <View style={styles.sectionGroup}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionLabel}>CareFam Smart Daily Reminder</Text>
          </View>

          <View style={styles.insetCard}>
            {/* A. Morning Check-in */}
            <View style={[styles.settingRow, styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="sunny-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Morning Check-in</Text>
                  <Text style={styles.rowDesc}>
                    Ingatkan cek jadwal kesehatan pagi hari
                  </Text>
                  <Pressable
                    style={styles.timeChip}
                    onPress={() => openTimeEditor('morning')}
                  >
                    <Ionicons
                      name="time-outline"
                      size={12}
                      color={notifSettingsColors.secondary}
                    />
                    <Text style={styles.timeChipText}>
                      {formatHHMM(
                        prefs.morningCheckinHour,
                        prefs.morningCheckinMinute
                      )}
                    </Text>
                  </Pressable>
                </View>
              </View>
              <Switch
                value={prefs.morningCheckinEnabled}
                onValueChange={(val) => {
                  void applyPreferencesUpdate(
                    { ...prefs, morningCheckinEnabled: val },
                    val
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={
                  prefs.morningCheckinEnabled
                    ? notifSettingsColors.primary
                    : '#F8FAFC'
                }
              />
            </View>

            {/* B. Daily Health Check */}
            <View style={[styles.settingRow, styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="pulse-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Daily Health Check</Text>
                  <Text style={styles.rowDesc}>
                    Aktif jika belum melakukan check-in harian
                  </Text>
                  <Pressable
                    style={styles.timeChip}
                    onPress={() => openTimeEditor('dailyCheck')}
                  >
                    <Ionicons
                      name="time-outline"
                      size={12}
                      color={notifSettingsColors.secondary}
                    />
                    <Text style={styles.timeChipText}>
                      {formatHHMM(prefs.dailyCheckHour, prefs.dailyCheckMinute)}
                    </Text>
                  </Pressable>
                </View>
              </View>
              <Switch
                value={prefs.dailyCheckEnabled}
                onValueChange={(val) => {
                  void applyPreferencesUpdate(
                    { ...prefs, dailyCheckEnabled: val },
                    val
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={
                  prefs.dailyCheckEnabled
                    ? notifSettingsColors.primary
                    : '#F8FAFC'
                }
              />
            </View>

            {/* C. Evening Reminder */}
            <View style={[styles.settingRow, styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="moon-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Evening Reminder</Text>
                  <Text style={styles.rowDesc}>
                    Aktif bila masih ada jadwal hari ini belum selesai
                  </Text>
                  <Pressable
                    style={styles.timeChip}
                    onPress={() => openTimeEditor('evening')}
                  >
                    <Ionicons
                      name="time-outline"
                      size={12}
                      color={notifSettingsColors.secondary}
                    />
                    <Text style={styles.timeChipText}>
                      {formatHHMM(
                        prefs.eveningReminderHour,
                        prefs.eveningReminderMinute
                      )}
                    </Text>
                  </Pressable>
                </View>
              </View>
              <Switch
                value={prefs.eveningReminderEnabled}
                onValueChange={(val) => {
                  void applyPreferencesUpdate(
                    { ...prefs, eveningReminderEnabled: val },
                    val
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={
                  prefs.eveningReminderEnabled
                    ? notifSettingsColors.primary
                    : '#F8FAFC'
                }
              />
            </View>

            {/* D. Weekly Check-in */}
            <View style={[styles.settingRow, styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="calendar-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Weekly Check-in</Text>
                  <Text style={styles.rowDesc}>
                    Tinjau kondisi kesehatan keluarga setiap Minggu
                  </Text>
                  <Pressable
                    style={styles.timeChip}
                    onPress={() => openTimeEditor('weekly')}
                  >
                    <Ionicons
                      name="time-outline"
                      size={12}
                      color={notifSettingsColors.secondary}
                    />
                    <Text style={styles.timeChipText}>
                      Minggu •{' '}
                      {formatHHMM(
                        prefs.weeklyCheckinHour,
                        prefs.weeklyCheckinMinute
                      )}
                    </Text>
                  </Pressable>
                </View>
              </View>
              <Switch
                value={prefs.weeklyCheckinEnabled}
                onValueChange={(val) => {
                  void applyPreferencesUpdate(
                    { ...prefs, weeklyCheckinEnabled: val },
                    val
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={
                  prefs.weeklyCheckinEnabled
                    ? notifSettingsColors.primary
                    : '#F8FAFC'
                }
              />
            </View>

            {/* E. Edukasi Kesehatan */}
            <View style={styles.settingRow}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="book-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Edukasi Kesehatan</Text>
                  <Text style={styles.rowDesc}>
                    Notifikasi push saat admin menerbitkan artikel baru
                  </Text>
                </View>
              </View>
              <Switch
                value={prefs.educationUpdatesEnabled}
                onValueChange={(val) => {
                  void applyPreferencesUpdate(
                    { ...prefs, educationUpdatesEnabled: val },
                    false
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={
                  prefs.educationUpdatesEnabled
                    ? notifSettingsColors.primary
                    : '#F8FAFC'
                }
              />
            </View>
          </View>
        </View>

        {/* SECTION 2: NOTIFIKASI BERBASIS SISTEM */}
        <View style={styles.sectionGroup}>
          <Text style={styles.sectionLabel}>Notifikasi Berbasis Sistem</Text>
          <View style={styles.insetCard}>
            <View style={[styles.settingRow, styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="people-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Pengingat Kesehatan Keluarga</Text>
                  <Text style={styles.rowDesc}>
                    Terima pemberitahuan jadwal kesehatan dari grup keluarga
                  </Text>
                </View>
              </View>
              <Switch
                value={prefs.familyRemindersEnabled}
                onValueChange={(val) => {
                  void applyPreferencesUpdate(
                    { ...prefs, familyRemindersEnabled: val },
                    false
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={
                  prefs.familyRemindersEnabled
                    ? notifSettingsColors.primary
                    : '#F8FAFC'
                }
              />
            </View>

            <View style={[styles.settingRow, styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="document-text-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Pembaruan Rekam Medis</Text>
                  <Text style={styles.rowDesc}>
                    Pemberitahuan terkait pembaruan dokumen medis keluarga
                  </Text>
                </View>
              </View>
              <Switch
                value={prefs.medicalRecordUpdatesEnabled}
                onValueChange={(val) => {
                  void applyPreferencesUpdate(
                    { ...prefs, medicalRecordUpdatesEnabled: val },
                    false
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={
                  prefs.medicalRecordUpdatesEnabled
                    ? notifSettingsColors.primary
                    : '#F8FAFC'
                }
              />
            </View>

            <Pressable
              style={[styles.settingRow, styles.rowBorder]}
              onPress={() => router.push('/emergency-sos')}
            >
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="warning-outline"
                    size={17}
                    color={notifSettingsColors.warning}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Emergency SOS (Simulasi)</Text>
                  <Text style={styles.rowDesc}>
                    Mode simulasi pembelajaran — tidak menghubungi layanan darurat
                  </Text>
                </View>
              </View>
              <View style={[styles.statusBadge, styles.statusBadgeSim]}>
                <Text
                  style={[styles.statusBadgeText, styles.statusBadgeTextSim]}
                >
                  SIMULASI
                </Text>
              </View>
            </Pressable>

            <Pressable
              style={styles.settingRow}
              onPress={() => router.push('/push-notifications')}
            >
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="radio-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle}>Remote Push (FCM / APNs)</Text>
                  <Text style={styles.rowDesc}>
                    Kelola Expo Push Token untuk notifikasi server & artikel baru
                  </Text>
                </View>
              </View>
              <Ionicons
                name="chevron-forward"
                size={18}
                color={notifSettingsColors.muted}
              />
            </Pressable>
          </View>
        </View>

        {/* SECTION 3: PENGUJIAN NOTIFIKASI (PRAKTIKUM & UAP) */}
        <View style={styles.sectionGroup}>
          <Text style={styles.sectionLabel}>Pengujian Notifikasi</Text>
          <View style={styles.insetCard}>
            {/* Status & Permintaan Izin */}
            <View style={[styles.settingRow, styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={17}
                    color={notifSettingsColors.secondary}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>Status Izin Notifikasi</Text>
                  <Text style={styles.rowDesc}>
                    Diperlukan untuk notifikasi lokal & terjadwal
                  </Text>
                </View>
              </View>
              <View
                style={[
                  styles.statusBadge,
                  isGranted && styles.statusBadgeGranted,
                  isDenied && styles.statusBadgeDenied,
                ]}
              >
                <Text
                  style={[
                    styles.statusBadgeText,
                    isGranted && styles.statusBadgeTextGranted,
                    isDenied && styles.statusBadgeTextDenied,
                  ]}
                >
                  {getPermissionLabel(permissionState)}
                </Text>
              </View>
            </View>

            <View style={styles.testCardBody}>
              {!isGranted ? (
                <Pressable
                  style={styles.secondaryBtn}
                  onPress={() => {
                    void handleRequestPermission();
                  }}
                >
                  <Ionicons
                    name="notifications-outline"
                    size={16}
                    color={notifSettingsColors.primary}
                  />
                  <Text style={styles.secondaryBtnText}>
                    Minta Izin Notifikasi
                  </Text>
                </Pressable>
              ) : null}

              {/* Topik Uji */}
              <Text style={styles.testSubTitle}>Topik Pengujian</Text>
              <View style={styles.chipRow}>
                {TEST_PRESETS.map((preset) => {
                  const active = preset.id === selectedPresetId;
                  return (
                    <Pressable
                      key={preset.id}
                      style={[
                        styles.choiceChip,
                        active && styles.choiceChipActive,
                      ]}
                      onPress={() => setSelectedPresetId(preset.id)}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextActive,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Notifikasi Lokal Instan */}
              <Text style={styles.testSubTitle}>Notifikasi Lokal Instan</Text>
              <Pressable
                disabled={isTestBusy}
                style={styles.secondaryBtn}
                onPress={() => {
                  void handleSendInstantTest();
                }}
              >
                <Ionicons
                  name="flash-outline"
                  size={16}
                  color={notifSettingsColors.primary}
                />
                <Text style={styles.secondaryBtnText}>
                  Kirim Notifikasi Instan
                </Text>
              </Pressable>
              {lastInstantId ? (
                <Text style={styles.metaCaption}>
                  ID instan terakhir: {lastInstantId}
                </Text>
              ) : null}

              {/* Notifikasi Terjadwal (Delay 5, 10, 30, 60 detik) */}
              <Text style={styles.testSubTitle}>
                Notifikasi Terjadwal (Delay)
              </Text>
              <View style={styles.chipRow}>
                {DELAY_OPTIONS.map((sec) => {
                  const active = selectedDelay === sec;
                  return (
                    <Pressable
                      key={sec}
                      disabled={hasActiveDelayed}
                      style={[
                        styles.choiceChip,
                        active && styles.choiceChipActive,
                      ]}
                      onPress={() => setSelectedDelay(sec)}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextActive,
                        ]}
                      >
                        {sec} detik
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Pressable
                disabled={isTestBusy || hasActiveDelayed}
                style={[
                  styles.primaryBtn,
                  (isTestBusy || hasActiveDelayed) && { opacity: 0.65 },
                ]}
                onPress={() => {
                  void handleScheduleDelayedTest();
                }}
              >
                <Ionicons name="time-outline" size={16} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>
                  {hasActiveDelayed
                    ? `Menunggu (${remainingSeconds} detik)`
                    : `Jadwalkan (${selectedDelay} detik)`}
                </Text>
              </Pressable>

              {hasActiveDelayed && activeDelayed ? (
                <View style={styles.activeScheduleBox}>
                  <Text style={styles.activeScheduleText}>
                    Jadwal aktif ({remainingSeconds} dtk) • ID:{' '}
                    {activeDelayed.id}
                  </Text>
                  <Pressable
                    style={styles.dangerBtn}
                    onPress={() => {
                      void handleCancelDelayedTest();
                    }}
                  >
                    <Ionicons
                      name="close-circle-outline"
                      size={16}
                      color={notifSettingsColors.danger}
                    />
                    <Text style={styles.dangerBtnText}>
                      Batalkan Jadwal Tertunda
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {/* Pengujian Notifikasi Harian (Daily) */}
              <Text style={styles.testSubTitle}>
                Pengujian Notifikasi Harian (Daily • Presisi 1 Menit)
              </Text>
              <ExactTimePicker
                hour={dailyTestHour}
                minute={dailyTestMinute}
                compact
                disabled={isTestBusy}
                accessibilityLabelPrefix="Waktu uji harian"
                onChange={(nextH, nextM) => {
                  setDailyTestHour(nextH);
                  setDailyTestMinute(nextM);
                }}
              />
              <Pressable
                style={styles.secondaryBtn}
                onPress={() => {
                  void handleScheduleDailyTest();
                }}
              >
                <Text style={styles.secondaryBtnText}>
                  Jadwalkan Daily ({formatHHMM(dailyTestHour, dailyTestMinute)})
                </Text>
              </Pressable>

              {isDailyTestScheduled ? (
                <Pressable
                  style={styles.dangerBtn}
                  onPress={() => {
                    void handleCancelDailyTest();
                  }}
                >
                  <Text style={styles.dangerBtnText}>
                    Batalkan Uji Harian (Daily)
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Modal Ubah Waktu Smart Daily Reminder (Presisi 1 Menit + Input Manual) */}
      <Modal
        visible={editingTimeKey !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingTimeKey(null)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setEditingTimeKey(null)}
        >
          <Pressable
            style={[
              styles.pickerSheet,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />
            <Text style={styles.pickerTitle}>
              Atur Waktu Pengingat (24 Jam)
            </Text>

            <View style={{ marginBottom: 16 }}>
              <ExactTimePicker
                hour={pickerHour}
                minute={pickerMinute}
                accessibilityLabelPrefix="Waktu Smart Daily Reminder"
                onChange={(nextH, nextM) => {
                  setPickerHour(nextH);
                  setPickerMinute(nextM);
                }}
              />
            </View>

            <Pressable
              style={styles.primaryBtn}
              onPress={() => {
                void saveEditedTime();
              }}
            >
              <Text style={styles.primaryBtnText}>
                Simpan Waktu ({formatHHMM(pickerHour, pickerMinute)})
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
