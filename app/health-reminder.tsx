import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getFloatingNavBottomPadding } from '../components/navigation/FloatingBottomNav';
import { HealthCalendarView } from '../components/reminders/HealthCalendarView';
import { ReminderFormSheet } from '../components/reminders/ReminderFormSheet';
import { useAuth } from '../context/AuthContext';
import {
  FamilyGroupSummary,
  getFamilyMembers,
  getMyFamilyGroups,
  subscribeFamilyMembershipChanged,
} from '../services/familyService';
import {
  computeHealthReminderStatus,
  createHealthReminder,
  deleteHealthReminder,
  formatShortIndonesianDate,
  getHealthReminderSummary,
  getLocalDateString,
  getUserHealthRemindersWithMeta,
  loadUserNotificationPreferences,
  recordDailyHealthCheckin,
  subscribeHealthRemindersRealtime,
  toggleHealthReminderCompleted,
  updateHealthReminder,
} from '../services/healthReminderService';
import {
  cancelPersonalReminderNotificationAsync,
  ensureNotificationPermissionAsync,
  getNotificationPermissionStateAsync,
  NotificationPermissionState,
  syncAllPersonalReminderNotificationsAsync,
  syncPersonalReminderNotificationAsync,
  syncPersonalReminderNotificationDetailedAsync,
  syncSmartDailyRemindersAsync,
} from '../services/localNotificationService';
import { reminderColors, styles } from '../styles/userHealthReminder.styles';
import type { FamilyMember } from '../types';
import {
  CreateHealthReminderInput,
  DEFAULT_USER_NOTIFICATION_PREFERENCES,
  formatOffsetLabel,
  getReminderCategoryMeta,
  getReminderFrequencyLabel,
  HealthReminderAudienceFilter,
  HealthReminderFilter,
  HealthReminderItem,
  HealthReminderStatus,
  UserNotificationPreferences,
} from '../types/healthReminder';
import {
  triggerLightImpact,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from '../utils/haptics';

const FILTER_OPTIONS: ReadonlyArray<{
  key: HealthReminderFilter;
  label: string;
}> = [
  { key: 'all', label: 'Semua' },
  { key: 'upcoming', label: 'Mendatang' },
  { key: 'completed', label: 'Selesai' },
  { key: 'missed', label: 'Terlewat' },
];

const AUDIENCE_FILTER_OPTIONS: ReadonlyArray<{
  key: HealthReminderAudienceFilter;
  label: string;
}> = [
  { key: 'all', label: 'Semua' },
  { key: 'personal', label: 'Pribadi' },
  { key: 'family', label: 'Keluarga' },
  { key: 'assigned_to_me', label: 'Untuk Saya' },
];

function getAudienceBadge(item: HealthReminderItem): {
  label: string;
  bg: string;
  color: string;
} {
  if (item.scope === 'personal') {
    return {
      label: 'Pribadi',
      bg: '#F1F5F9',
      color: '#475569',
    };
  }
  if (item.isAssignedToMe) {
    return {
      label: 'Untuk Saya',
      bg: '#E0F2FE',
      color: '#0369A1',
    };
  }
  return {
    label: 'Keluarga',
    bg: '#EDF4FC',
    color: '#3878B8',
  };
}

function getStatusBadgeStyle(status: HealthReminderStatus): {
  label: string;
  bg: string;
  color: string;
} {
  if (status === 'completed') {
    return {
      label: 'Selesai',
      bg: reminderColors.successBg,
      color: reminderColors.success,
    };
  }
  if (status === 'missed') {
    return {
      label: 'Terlewat',
      bg: reminderColors.dangerBg,
      color: reminderColors.danger,
    };
  }
  return {
    label: 'Mendatang',
    bg: reminderColors.softTint,
    color: reminderColors.secondary,
  };
}

export default function HealthReminderScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ reminderId?: string }>();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const activeUserId = user?.id ?? '';
  const userDisplayName =
    (user?.user_metadata?.full_name as string | undefined) ||
    (user?.user_metadata?.callsign as string | undefined) ||
    'Keluarga';

  const [reminders, setReminders] = useState<HealthReminderItem[]>([]);
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [familyGroups, setFamilyGroups] = useState<FamilyGroupSummary[]>([]);
  const [prefs, setPrefs] = useState<UserNotificationPreferences>(
    DEFAULT_USER_NOTIFICATION_PREFERENCES
  );
  const [permissionState, setPermissionState] =
    useState<NotificationPermissionState>('undetermined');

  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [audienceFilter, setAudienceFilter] =
    useState<HealthReminderAudienceFilter>('all');
  const [activeFilter, setActiveFilter] = useState<HealthReminderFilter>('all');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);

  const [isFormVisible, setIsFormVisible] = useState<boolean>(false);
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [editingItem, setEditingItem] = useState<HealthReminderItem | null>(
    null
  );
  const [formInitialDate, setFormInitialDate] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<HealthReminderItem | null>(null);
  const [handledDeepLinkId, setHandledDeepLinkId] = useState<string | null>(
    null
  );

  const memberNameByUserId = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of familyMembers) {
      if (member.userId) {
        map.set(member.userId, member.name);
      }
    }
    return map;
  }, [familyMembers]);

  const formatRecipientsSummary = useCallback(
    (item: HealthReminderItem): string => {
      if (item.scope === 'personal') return 'Diri Sendiri';
      if (item.recipientMode === 'all') return 'Seluruh Keluarga';
      if (item.recipients.length === 0) return 'Anggota Terpilih';
      const names = item.recipients.map((r) => {
        if (r.recipientUserId === activeUserId) return 'Saya';
        return memberNameByUserId.get(r.recipientUserId) ?? 'Anggota';
      });
      return names.join(', ');
    },
    [activeUserId, memberNameByUserId]
  );

  const loadAllData = useCallback(
    async (refresh = false) => {
      if (!activeUserId) {
        setReminders([]);
        setFamilyGroups([]);
        setIsLoading(false);
        return;
      }

      if (refresh) setIsRefreshing(true);
      else setIsLoading(true);
      setLoadError(null);

      try {
        const [fetchRes, members, groups, loadedPrefs, perm] =
          await Promise.all([
            getUserHealthRemindersWithMeta(activeUserId),
            getFamilyMembers(),
            getMyFamilyGroups(),
            loadUserNotificationPreferences(activeUserId),
            getNotificationPermissionStateAsync(),
          ]);

        setReminders(fetchRes.items);
        setFamilyMembers(members);
        setFamilyGroups(groups);
        setPrefs(loadedPrefs);
        setPermissionState(perm.status);

        void syncAllPersonalReminderNotificationsAsync(
          activeUserId,
          fetchRes.items,
          { isAuthoritative: fetchRes.isAuthoritative }
        );

        if (perm.granted) {
          void syncSmartDailyRemindersAsync({
            userId: activeUserId,
            displayName: userDisplayName,
            preferences: loadedPrefs,
            reminders: fetchRes.items,
            requestPermission: false,
          });
        }
      } catch (err: unknown) {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat jadwal pengingat kesehatan.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [activeUserId, userDisplayName]
  );

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  // Sinkronisasi realtime saat ada perubahan pengingat keluarga atau keanggotaan grup
  useEffect(() => {
    if (!activeUserId) return;
    const unsubRealtime = subscribeHealthRemindersRealtime(activeUserId, () => {
      void loadAllData(true);
    });
    const unsubFamily = subscribeFamilyMembershipChanged(() => {
      void loadAllData(true);
    });
    return () => {
      unsubRealtime();
      unsubFamily();
    };
  }, [activeUserId, loadAllData]);

  // Buka detail pengingat otomatis saat pengguna mengetuk notifikasi dengan reminderId
  useEffect(() => {
    const requestedId =
      typeof params.reminderId === 'string' ? params.reminderId.trim() : '';
    if (!requestedId || requestedId === handledDeepLinkId || isLoading) return;
    const matched = reminders.find((r) => r.id === requestedId);
    if (matched) {
      setDetailItem(matched);
      setHandledDeepLinkId(requestedId);
    }
  }, [params.reminderId, reminders, handledDeepLinkId, isLoading]);

  const showFeedback = (type: 'info' | 'error', text: string) => {
    setFeedback({ type, text });
  };

  const handleRequestPermission = async () => {
    const result = await ensureNotificationPermissionAsync();
    setPermissionState(result.status);
    if (result.granted && activeUserId) {
      await syncAllPersonalReminderNotificationsAsync(activeUserId, reminders, {
        isAuthoritative: true,
      });
      await syncSmartDailyRemindersAsync({
        userId: activeUserId,
        displayName: userDisplayName,
        preferences: prefs,
        reminders,
        requestPermission: false,
      });
      showFeedback('info', 'Izin notifikasi diaktifkan dan jadwal disinkronkan.');
    } else {
      showFeedback(
        'error',
        result.canAskAgain
          ? 'Izin notifikasi belum diberikan.'
          : 'Izin notifikasi ditolak permanen. Aktifkan melalui Pengaturan perangkat.'
      );
    }
  };

  const handleOpenCreate = (datePreset?: string) => {
    void triggerLightImpact();
    setFormMode('create');
    setEditingItem(null);
    setFormInitialDate(datePreset ?? null);
    setIsFormVisible(true);
  };

  const handleOpenEdit = (item: HealthReminderItem) => {
    void triggerLightImpact();
    setDetailItem(null);
    setFormMode('edit');
    setEditingItem(item);
    setFormInitialDate(null);
    setIsFormVisible(true);
  };

  const handleSubmitForm = async (input: CreateHealthReminderInput) => {
    if (!activeUserId) return;
    setIsSubmitting(true);
    setFeedback(null);

    try {
      let savedItem: HealthReminderItem;
      let nextList: HealthReminderItem[];

      if (formMode === 'edit' && editingItem) {
        savedItem = await updateHealthReminder(
          activeUserId,
          editingItem.id,
          input
        );
        nextList = reminders.map((r) =>
          r.id === savedItem.id ? savedItem : r
        );
      } else {
        savedItem = await createHealthReminder(activeUserId, input);
        nextList = [savedItem, ...reminders];
      }

      setReminders(nextList);
      setIsFormVisible(false);

      const syncResult = await syncPersonalReminderNotificationDetailedAsync(
        activeUserId,
        savedItem,
        savedItem.scope === 'personal'
      );
      const perm = await getNotificationPermissionStateAsync();
      setPermissionState(perm.status);

      await syncSmartDailyRemindersAsync({
        userId: activeUserId,
        displayName: userDisplayName,
        preferences: prefs,
        reminders: nextList,
        requestPermission: false,
      });

      void triggerSuccessHaptic();

      if (savedItem.scope === 'family') {
        showFeedback(
          'info',
          formMode === 'edit'
            ? 'Pengingat keluarga diperbarui.'
            : 'Pengingat keluarga berhasil disimpan.'
        );
      } else if (Platform.OS === 'web') {
        showFeedback(
          'info',
          formMode === 'edit'
            ? 'Pengingat kesehatan diperbarui.'
            : 'Pengingat pribadi berhasil ditambahkan.'
        );
      } else if (syncResult.scheduled && syncResult.nextTriggerDate) {
        const hh = syncResult.nextTriggerDate
          .getHours()
          .toString()
          .padStart(2, '0');
        const mm = syncResult.nextTriggerDate
          .getMinutes()
          .toString()
          .padStart(2, '0');
        const fireDateStr = getLocalDateString(syncResult.nextTriggerDate);
        const todayDateStr = getLocalDateString();
        const dayHint =
          fireDateStr === todayDateStr
            ? 'hari ini'
            : formatShortIndonesianDate(fireDateStr);
        showFeedback(
          'info',
          `${formMode === 'edit' ? 'Pengingat diperbarui' : 'Pengingat ditambahkan'}. Notifikasi dijadwalkan ${dayHint} pukul ${hh}:${mm}.`
        );
      } else if (syncResult.reason === 'permission_denied') {
        showFeedback(
          'error',
          'Pengingat tersimpan. Aktifkan izin notifikasi perangkat agar pengingat berbunyi.'
        );
      } else if (syncResult.reason === 'no_future_trigger') {
        showFeedback(
          'error',
          'Pengingat tersimpan, namun waktu jadwal sudah terlewat sehingga notifikasi tidak dijadwalkan.'
        );
      } else if (syncResult.reason === 'error') {
        showFeedback(
          'error',
          `Pengingat tersimpan, tetapi gagal menjadwalkan notifikasi: ${syncResult.errorMessage ?? 'kesalahan perangkat'}`
        );
      } else {
        showFeedback(
          'info',
          formMode === 'edit'
            ? 'Pengingat kesehatan diperbarui.'
            : 'Pengingat pribadi berhasil ditambahkan.'
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleCompleted = async (item: HealthReminderItem) => {
    if (!activeUserId) return;
    void triggerSelectionHaptic();

    try {
      const updated = await toggleHealthReminderCompleted(activeUserId, item);
      const nextList = reminders.map((r) => (r.id === updated.id ? updated : r));
      setReminders(nextList);

      if (detailItem?.id === updated.id) {
        setDetailItem(updated);
      }

      await syncPersonalReminderNotificationAsync(activeUserId, updated, false);
      await syncSmartDailyRemindersAsync({
        userId: activeUserId,
        displayName: userDisplayName,
        preferences: prefs,
        reminders: nextList,
        requestPermission: false,
      });

      const nowCompleted = computeHealthReminderStatus(updated) === 'completed';
      showFeedback(
        'info',
        nowCompleted
          ? `"${updated.title}" ditandai selesai.`
          : `Status selesai "${updated.title}" dibatalkan.`
      );
    } catch (err: unknown) {
      showFeedback(
        'error',
        err instanceof Error ? err.message : 'Gagal memperbarui status.'
      );
    }
  };

  const handleToggleActive = async (
    item: HealthReminderItem,
    nextActive: boolean
  ) => {
    if (!activeUserId) return;
    void triggerSelectionHaptic();

    try {
      const updated = await updateHealthReminder(activeUserId, item.id, {
        isActive: nextActive,
      });
      const nextList = reminders.map((r) => (r.id === updated.id ? updated : r));
      setReminders(nextList);

      if (nextActive) {
        await syncPersonalReminderNotificationAsync(activeUserId, updated, true);
        const perm = await getNotificationPermissionStateAsync();
        setPermissionState(perm.status);
      } else {
        await cancelPersonalReminderNotificationAsync(activeUserId, updated.id);
      }

      await syncSmartDailyRemindersAsync({
        userId: activeUserId,
        displayName: userDisplayName,
        preferences: prefs,
        reminders: nextList,
        requestPermission: false,
      });

      showFeedback(
        'info',
        nextActive
          ? `Pengingat "${updated.title}" diaktifkan.`
          : `Pengingat "${updated.title}" dinonaktifkan.`
      );
    } catch (err: unknown) {
      showFeedback(
        'error',
        err instanceof Error ? err.message : 'Gagal mengubah status pengingat.'
      );
    }
  };

  const executeDelete = async (item: HealthReminderItem) => {
    if (!activeUserId) return;
    try {
      await cancelPersonalReminderNotificationAsync(activeUserId, item.id);
      await deleteHealthReminder(activeUserId, item.id, item);

      const nextList = reminders.filter((r) => r.id !== item.id);
      setReminders(nextList);
      setDetailItem(null);

      await syncSmartDailyRemindersAsync({
        userId: activeUserId,
        displayName: userDisplayName,
        preferences: prefs,
        reminders: nextList,
        requestPermission: false,
      });

      showFeedback('info', `Pengingat "${item.title}" dihapus.`);
    } catch (err: unknown) {
      showFeedback(
        'error',
        err instanceof Error ? err.message : 'Gagal menghapus pengingat.'
      );
    }
  };

  const handleDeleteConfirmation = (item: HealthReminderItem) => {
    if (Platform.OS === 'web') {
      const confirmed =
        typeof window !== 'undefined'
          ? window.confirm(`Hapus pengingat "${item.title}"?`)
          : true;
      if (confirmed) {
        void executeDelete(item);
      }
      return;
    }

    Alert.alert(
      'Hapus Pengingat',
      `Hapus jadwal "${item.title}" beserta notifikasinya?`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: () => {
            void executeDelete(item);
          },
        },
      ]
    );
  };

  const handleDailyCheckin = async () => {
    if (!activeUserId) return;
    void triggerSuccessHaptic();
    const updatedPrefs = await recordDailyHealthCheckin(activeUserId);
    setPrefs(updatedPrefs);
    await syncSmartDailyRemindersAsync({
      userId: activeUserId,
      displayName: userDisplayName,
      preferences: updatedPrefs,
      reminders,
      requestPermission: false,
    });
    showFeedback(
      'info',
      'Check-in harian tercatat. Pengingat Daily Health Check hari ini tidak perlu dikirim.'
    );
  };

  const summary = getHealthReminderSummary(reminders);
  const todayStr = getLocalDateString();
  const isCheckedInToday = prefs.lastCheckinDate === todayStr;

  const filteredReminders = reminders.filter((item) => {
    if (audienceFilter === 'personal' && item.scope !== 'personal') {
      return false;
    }
    if (audienceFilter === 'family' && item.scope !== 'family') {
      return false;
    }
    if (
      audienceFilter === 'assigned_to_me' &&
      !(item.scope === 'family' && item.isAssignedToMe)
    ) {
      return false;
    }
    if (activeFilter === 'all') return true;
    return computeHealthReminderStatus(item) === activeFilter;
  });

  return (
    <View style={styles.container}>
      {/* Header Soft Gradient & Bentuk Abstrak (Konsisten dengan Dashboard User) */}
      <View style={styles.headerOuterShadow}>
        <LinearGradient
          colors={['#CFE4FA', '#E5F0FC', '#F7FAFE']}
          locations={[0, 0.56, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.headerGradient,
            { paddingTop: Math.max(insets.top + 10, 18) },
          ]}
        >
          <View pointerEvents="none" style={styles.abstractOrbTopRight} />
          <View pointerEvents="none" style={styles.abstractOrbBottomLeft} />

          <View style={styles.headerTopRow}>
            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                Pengingat Kesehatan
              </Text>
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                Jadwal obat, kontrol, & rutinitas keluarga
              </Text>
            </View>

            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pengaturan Notifikasi"
                onPress={() => {
                  void triggerLightImpact();
                  router.push('/notification-settings');
                }}
                style={({ pressed }) => [
                  styles.settingsIconButton,
                  { opacity: pressed ? 0.78 : 1 },
                ]}
              >
                <Ionicons
                  name="settings-outline"
                  size={20}
                  color={reminderColors.primary}
                />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah pengingat kesehatan"
                onPress={() => handleOpenCreate()}
                style={({ pressed }) => [
                  styles.addIconButton,
                  { opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <Ionicons name="add" size={18} color="#FFFFFF" />
                <Text style={styles.addIconButtonText}>Tambah</Text>
              </Pressable>
            </View>
          </View>

          {/* Ringkasan Pengingat Aktual */}
          <View style={styles.summaryGrid}>
            <View style={styles.summaryCard}>
              <Text style={styles.summaryValue}>{summary.upcoming}</Text>
              <Text style={styles.summaryLabel}>Mendatang</Text>
            </View>
            <View style={styles.summaryCard}>
              <Text style={[styles.summaryValue, styles.summaryValueSuccess]}>
                {summary.completed}
              </Text>
              <Text style={styles.summaryLabel}>Selesai</Text>
            </View>
            <View style={styles.summaryCard}>
              <Text style={[styles.summaryValue, styles.summaryValueDanger]}>
                {summary.missed}
              </Text>
              <Text style={styles.summaryLabel}>Terlewat</Text>
            </View>
          </View>
        </LinearGradient>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getFloatingNavBottomPadding(insets.bottom) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void loadAllData(true);
            }}
            colors={[reminderColors.secondary]}
            tintColor={reminderColors.secondary}
          />
        }
      >
        {/* Daily Check-in Strip (Terhubung ke Smart Daily Reminder) */}
        <View style={styles.checkinBanner}>
          <View style={styles.checkinLeft}>
            <View
              style={[
                styles.checkinIconCircle,
                isCheckedInToday && styles.checkinIconCircleDone,
              ]}
            >
              <Ionicons
                name={
                  isCheckedInToday
                    ? 'checkmark-circle'
                    : 'sunny-outline'
                }
                size={18}
                color={
                  isCheckedInToday
                    ? reminderColors.success
                    : reminderColors.secondary
                }
              />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.checkinTitle}>Check-in Kesehatan Harian</Text>
              <Text style={styles.checkinSubtitle} numberOfLines={1}>
                {isCheckedInToday
                  ? 'Aktivitas check-in hari ini sudah tercatat'
                  : 'Catat pengecekan jadwal keluarga hari ini'}
              </Text>
            </View>
          </View>

          {isCheckedInToday ? (
            <View style={styles.checkinDoneBadge}>
              <Ionicons
                name="checkmark"
                size={13}
                color={reminderColors.success}
              />
              <Text style={styles.checkinDoneText}>Selesai</Text>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Catat check-in hari ini"
              onPress={() => {
                void handleDailyCheckin();
              }}
              style={({ pressed }) => [
                styles.checkinActionPill,
                { opacity: pressed ? 0.82 : 1 },
              ]}
            >
              <Text style={styles.checkinActionText}>Check-in</Text>
            </Pressable>
          )}
        </View>

        {/* Peringatan Halus bila Izin Notifikasi Belum Aktif pada Native */}
        {Platform.OS !== 'web' && permissionState === 'denied' ? (
          <View style={styles.permissionBanner}>
            <Text style={styles.permissionBannerText}>
              Izin notifikasi perangkat nonaktif. Pengingat tetap tercatat, namun
              tidak dapat muncul sebagai notifikasi.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void handleRequestPermission();
              }}
              style={styles.permissionBannerAction}
            >
              <Text style={styles.permissionBannerActionText}>Aktifkan</Text>
            </Pressable>
          </View>
        ) : null}

        {feedback ? (
          <View
            style={[
              styles.feedbackToast,
              feedback.type === 'error' && styles.feedbackToastError,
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
                  ? reminderColors.danger
                  : reminderColors.secondary
              }
            />
            <Text
              style={[
                styles.feedbackToastText,
                feedback.type === 'error' && styles.feedbackToastTextError,
              ]}
            >
              {feedback.text}
            </Text>
          </View>
        ) : null}

        {/* Pemilih Tampilan: Daftar Pengingat vs Kalender Kesehatan */}
        <View style={styles.viewModeBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: viewMode === 'list' }}
            onPress={() => {
              void triggerSelectionHaptic();
              setViewMode('list');
            }}
            style={[
              styles.viewModePill,
              viewMode === 'list' && styles.viewModePillActive,
            ]}
          >
            <Ionicons
              name="list-outline"
              size={15}
              color={
                viewMode === 'list' ? '#FFFFFF' : reminderColors.muted
              }
            />
            <Text
              style={[
                styles.viewModeText,
                viewMode === 'list' && styles.viewModeTextActive,
              ]}
            >
              Daftar Pengingat
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: viewMode === 'calendar' }}
            onPress={() => {
              void triggerSelectionHaptic();
              setViewMode('calendar');
            }}
            style={[
              styles.viewModePill,
              viewMode === 'calendar' && styles.viewModePillActive,
            ]}
          >
            <Ionicons
              name="calendar-outline"
              size={15}
              color={
                viewMode === 'calendar' ? '#FFFFFF' : reminderColors.muted
              }
            />
            <Text
              style={[
                styles.viewModeText,
                viewMode === 'calendar' && styles.viewModeTextActive,
              ]}
            >
              Kalender
            </Text>
          </Pressable>
        </View>

        {/* Konten: Kalender Kesehatan atau Daftar Pengingat */}
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="small" color={reminderColors.secondary} />
            <Text style={styles.stateDesc}>Memuat jadwal pengingat...</Text>
          </View>
        ) : loadError ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconWrap}>
              <Ionicons
                name="cloud-offline-outline"
                size={24}
                color={reminderColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Gagal Memuat Jadwal</Text>
            <Text style={styles.stateDesc}>{loadError}</Text>
            <Pressable
              style={styles.stateCtaButton}
              onPress={() => {
                void loadAllData(true);
              }}
            >
              <Text style={styles.stateCtaText}>Coba Lagi</Text>
            </Pressable>
          </View>
        ) : viewMode === 'calendar' ? (
          <HealthCalendarView
            reminders={reminders}
            onSelectReminder={(item) => setDetailItem(item)}
            onAddReminderForDate={(dateStr) => handleOpenCreate(dateStr)}
          />
        ) : (
          <>
            {/* Filter Cakupan (Pribadi / Keluarga / Untuk Saya) */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.audienceFilterRow}
            >
              {AUDIENCE_FILTER_OPTIONS.map((opt) => {
                const selected = audienceFilter === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void triggerSelectionHaptic();
                      setAudienceFilter(opt.key);
                    }}
                    style={[
                      styles.audienceFilterPill,
                      selected && styles.audienceFilterPillActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.audienceFilterText,
                        selected && styles.audienceFilterTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Filter Status Jadwal */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
            >
              {FILTER_OPTIONS.map((filter) => {
                const selected = activeFilter === filter.key;
                return (
                  <Pressable
                    key={filter.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void triggerSelectionHaptic();
                      setActiveFilter(filter.key);
                    }}
                    style={[
                      styles.filterPill,
                      selected && styles.filterPillActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        selected && styles.filterPillTextActive,
                      ]}
                    >
                      {filter.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {filteredReminders.length === 0 ? (
              <View style={styles.stateCard}>
                <View style={styles.stateIconWrap}>
                  <Ionicons
                    name="calendar-outline"
                    size={24}
                    color={reminderColors.secondary}
                  />
                </View>
                <Text style={styles.stateTitle}>
                  {activeFilter === 'all'
                    ? 'Belum ada pengingat kesehatan'
                    : `Tidak ada jadwal ${FILTER_OPTIONS.find((f) => f.key === activeFilter)?.label.toLowerCase() ?? ''}`}
                </Text>
                <Text style={styles.stateDesc}>
                  {activeFilter === 'all'
                    ? 'Tambahkan jadwal minum obat, vitamin, imunisasi, atau kontrol rumah sakit keluarga.'
                    : 'Coba pilih filter lain atau tambahkan pengingat baru.'}
                </Text>
                {activeFilter === 'all' ? (
                  <Pressable
                    style={styles.stateCtaButton}
                    onPress={() => handleOpenCreate()}
                  >
                    <Ionicons name="add" size={16} color="#FFFFFF" />
                    <Text style={styles.stateCtaText}>Tambah Pengingat</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <View style={styles.listContainer}>
                {filteredReminders.map((item) => {
                  const catMeta = getReminderCategoryMeta(item.category);
                  const status = computeHealthReminderStatus(item);
                  const statusStyle = getStatusBadgeStyle(status);
                  const isCompleted = status === 'completed';

                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Detail pengingat ${item.title}`}
                      onPress={() => setDetailItem(item)}
                      style={[
                        styles.reminderCard,
                        !item.isActive && styles.reminderCardInactive,
                      ]}
                    >
                      <View style={styles.reminderCardTop}>
                        <View
                          style={[
                            styles.categoryIconBox,
                            { backgroundColor: catMeta.softBg },
                          ]}
                        >
                          <Ionicons
                            name={catMeta.icon}
                            size={19}
                            color={catMeta.tint}
                          />
                        </View>

                        <View style={styles.reminderInfoCol}>
                          <View style={styles.reminderTitleRow}>
                            <Text
                              style={[
                                styles.reminderTitle,
                                isCompleted && styles.reminderTitleCompleted,
                              ]}
                              numberOfLines={1}
                            >
                              {item.title}
                            </Text>
                            <View
                              style={[
                                styles.statusBadge,
                                { backgroundColor: statusStyle.bg },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.statusBadgeText,
                                  { color: statusStyle.color },
                                ]}
                              >
                                {statusStyle.label}
                              </Text>
                            </View>
                          </View>

                          <View style={styles.reminderMetaLine}>
                            {(() => {
                              const badge = getAudienceBadge(item);
                              return (
                                <View
                                  style={[
                                    styles.scopePill,
                                    { backgroundColor: badge.bg },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.scopePillText,
                                      { color: badge.color },
                                    ]}
                                  >
                                    {badge.label}
                                  </Text>
                                </View>
                              );
                            })()}

                            {item.scope === 'family' ? (
                              <View style={styles.metaTag}>
                                <Ionicons
                                  name="people-outline"
                                  size={12}
                                  color={reminderColors.muted}
                                />
                                <Text style={styles.metaText} numberOfLines={2}>
                                  {formatRecipientsSummary(item)}
                                </Text>
                              </View>
                            ) : null}

                            <View style={styles.metaTag}>
                              <Ionicons
                                name="time-outline"
                                size={12}
                                color={reminderColors.secondary}
                              />
                              <Text style={styles.metaTextStrong}>
                                {item.time}
                              </Text>
                            </View>

                            <View style={styles.metaTag}>
                              <Ionicons
                                name="repeat-outline"
                                size={12}
                                color={reminderColors.muted}
                              />
                              <Text style={styles.metaText}>
                                {getReminderFrequencyLabel(
                                  item.frequency,
                                  true
                                )}
                              </Text>
                            </View>

                            {item.notificationOffsets.length > 0 ? (
                              <View style={styles.metaTag}>
                                <Ionicons
                                  name="notifications-outline"
                                  size={12}
                                  color={reminderColors.secondary}
                                />
                                <Text style={styles.metaText}>
                                  {item.notificationOffsets.length > 1
                                    ? `${item.notificationOffsets.length} waktu`
                                    : formatOffsetLabel(
                                        item.notificationOffsets[0],
                                        {
                                          dayBeforeHour: item.dayBeforeHour,
                                          dayBeforeMinute: item.dayBeforeMinute,
                                          customOffsetMinutes:
                                            item.customOffsetMinutes,
                                        }
                                      )}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                        </View>
                      </View>

                      <View style={styles.cardFooterRow}>
                        {item.canComplete ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={
                              isCompleted
                                ? 'Batalkan status selesai'
                                : 'Tandai selesai'
                            }
                            onPress={() => {
                              void handleToggleCompleted(item);
                            }}
                            style={[
                              styles.completeToggleButton,
                              isCompleted && styles.completeToggleButtonDone,
                            ]}
                          >
                            <Ionicons
                              name={
                                isCompleted
                                  ? 'checkmark-circle'
                                  : 'checkmark-circle-outline'
                              }
                              size={16}
                              color={
                                isCompleted
                                  ? reminderColors.success
                                  : reminderColors.secondary
                              }
                            />
                            <Text
                              style={[
                                styles.completeToggleText,
                                isCompleted && styles.completeToggleTextDone,
                              ]}
                            >
                              {isCompleted ? 'Selesai' : 'Tandai Selesai'}
                            </Text>
                          </Pressable>
                        ) : (
                          <Text style={styles.readonlyHintText}>
                            Dibuat oleh {item.creatorName || 'anggota keluarga'}
                          </Text>
                        )}

                        {item.canEdit ? (
                          <View style={styles.switchWrap}>
                            <Text style={styles.switchLabel}>
                              {item.isActive ? 'Aktif' : 'Nonaktif'}
                            </Text>
                            <Switch
                              accessibilityLabel={`Aktifkan pengingat ${item.title}`}
                              value={item.isActive}
                              onValueChange={(val) => {
                                void handleToggleActive(item, val);
                              }}
                              trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                              thumbColor={
                                item.isActive ? reminderColors.primary : '#F8FAFC'
                              }
                            />
                          </View>
                        ) : (
                          <Text style={styles.switchLabel}>
                            {item.isActive ? 'Aktif' : 'Nonaktif'}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* Bottom Sheet Form Tambah / Edit Pengingat */}
      <ReminderFormSheet
        visible={isFormVisible}
        mode={formMode}
        activeUserId={activeUserId}
        initialItem={editingItem}
        initialDate={formInitialDate}
        familyMembers={familyMembers}
        familyGroups={familyGroups}
        isSubmitting={isSubmitting}
        onClose={() => setIsFormVisible(false)}
        onSubmit={handleSubmitForm}
      />

      {/* Bottom Sheet Detail Pengingat */}
      <Modal
        visible={detailItem !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setDetailItem(null)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setDetailItem(null)}
        >
          {detailItem ? (
            <Pressable
              style={[
                styles.detailSheet,
                { paddingBottom: Math.max(insets.bottom + 18, 24) },
              ]}
              onPress={(e) => e.stopPropagation()}
            >
              <View style={styles.sheetHandle} />

              <View style={styles.detailHeader}>
                <Text style={styles.detailTitle} numberOfLines={2}>
                  {detailItem.title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Tutup detail pengingat"
                  hitSlop={8}
                  onPress={() => setDetailItem(null)}
                >
                  <Ionicons
                    name="close"
                    size={22}
                    color={reminderColors.primary}
                  />
                </Pressable>
              </View>

              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.detailInfoCard}>
                  <View style={styles.detailInfoRow}>
                    <Text style={styles.detailInfoLabel}>Jenis Pengingat</Text>
                    <Text style={styles.detailInfoValue}>
                      {detailItem.scope === 'personal'
                        ? 'Pribadi'
                        : detailItem.recipientMode === 'all'
                          ? 'Seluruh Keluarga'
                          : 'Anggota Tertentu'}
                    </Text>
                  </View>
                  {detailItem.scope === 'family' ? (
                    <>
                      <View style={styles.detailInfoRow}>
                        <Text style={styles.detailInfoLabel}>Pembuat</Text>
                        <Text style={styles.detailInfoValue}>
                          {detailItem.isCreatedByMe
                            ? 'Saya'
                            : detailItem.creatorName ||
                              memberNameByUserId.get(detailItem.userId) ||
                              'Anggota Keluarga'}
                        </Text>
                      </View>
                      <View style={styles.detailInfoRow}>
                        <Text style={styles.detailInfoLabel}>Penerima</Text>
                        <Text style={styles.detailInfoValue}>
                          {formatRecipientsSummary(detailItem)}
                        </Text>
                      </View>
                      {detailItem.familyMemberId ? (
                        <View style={styles.detailInfoRow}>
                          <Text style={styles.detailInfoLabel}>Subjek</Text>
                          <Text style={styles.detailInfoValue}>
                            {detailItem.familyMemberName}
                          </Text>
                        </View>
                      ) : null}
                    </>
                  ) : null}
                  <View style={styles.detailInfoRow}>
                    <Text style={styles.detailInfoLabel}>Kategori</Text>
                    <Text style={styles.detailInfoValue}>
                      {getReminderCategoryMeta(detailItem.category).label}
                    </Text>
                  </View>
                  <View style={styles.detailInfoRow}>
                    <Text style={styles.detailInfoLabel}>Tanggal & Waktu</Text>
                    <Text style={styles.detailInfoValue}>
                      {formatShortIndonesianDate(detailItem.date)} •{' '}
                      {detailItem.time}
                    </Text>
                  </View>
                  <View style={styles.detailInfoRow}>
                    <Text style={styles.detailInfoLabel}>Pengulangan</Text>
                    <Text style={styles.detailInfoValue}>
                      {getReminderFrequencyLabel(detailItem.frequency)}
                    </Text>
                  </View>
                  <View style={styles.detailInfoRow}>
                    <Text style={styles.detailInfoLabel}>Pemberitahuan</Text>
                    <Text style={styles.detailInfoValue}>
                      {detailItem.notificationOffsets
                        .map((k) =>
                          formatOffsetLabel(k, {
                            dayBeforeHour: detailItem.dayBeforeHour,
                            dayBeforeMinute: detailItem.dayBeforeMinute,
                            customOffsetMinutes: detailItem.customOffsetMinutes,
                          })
                        )
                        .join(', ')}
                    </Text>
                  </View>
                  <View
                    style={[styles.detailInfoRow, styles.detailInfoRowLast]}
                  >
                    <Text style={styles.detailInfoLabel}>Status</Text>
                    <Text style={styles.detailInfoValue}>
                      {
                        getStatusBadgeStyle(
                          computeHealthReminderStatus(detailItem)
                        ).label
                      }{' '}
                      ({detailItem.isActive ? 'Notifikasi Aktif' : 'Nonaktif'})
                    </Text>
                  </View>
                </View>

                {detailItem.notes ? (
                  <View style={styles.detailNotesBox}>
                    <Text style={styles.detailNotesLabel}>Catatan</Text>
                    <Text style={styles.detailNotesText}>
                      {detailItem.notes}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.detailActionGrid}>
                  {detailItem.canComplete ? (
                    <Pressable
                      accessibilityRole="button"
                      style={styles.detailPrimaryBtn}
                      onPress={() => {
                        void handleToggleCompleted(detailItem);
                      }}
                    >
                      <Ionicons
                        name="checkmark-circle-outline"
                        size={18}
                        color="#FFFFFF"
                      />
                      <Text style={styles.detailPrimaryBtnText}>
                        {computeHealthReminderStatus(detailItem) === 'completed'
                          ? 'Batalkan Status Selesai'
                          : 'Tandai Selesai'}
                      </Text>
                    </Pressable>
                  ) : null}

                  {detailItem.canEdit || detailItem.canDelete ? (
                    <View style={styles.detailRowActions}>
                      {detailItem.canEdit ? (
                        <Pressable
                          accessibilityRole="button"
                          style={styles.detailSecondaryBtn}
                          onPress={() => handleOpenEdit(detailItem)}
                        >
                          <Ionicons
                            name="create-outline"
                            size={17}
                            color={reminderColors.primary}
                          />
                          <Text style={styles.detailSecondaryBtnText}>Edit</Text>
                        </Pressable>
                      ) : null}

                      {detailItem.canDelete ? (
                        <Pressable
                          accessibilityRole="button"
                          style={styles.detailDangerBtn}
                          onPress={() => handleDeleteConfirmation(detailItem)}
                        >
                          <Ionicons
                            name="trash-outline"
                            size={17}
                            color={reminderColors.danger}
                          />
                          <Text style={styles.detailDangerBtnText}>Hapus</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </ScrollView>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}
