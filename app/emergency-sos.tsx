import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Linking,
  Modal,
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
import { useAuth } from '../context/AuthContext';
import {
  getPermissionStatusLabel,
  useCurrentLocation,
} from '../hooks/useCurrentLocation';
import { supabase } from '../lib/supabase';
import { getFamilyMembers } from '../services/familyService';
import { getHospitals } from '../services/hospitalService';
import {
  getLinkedFamilyMemberContacts,
  LinkedFamilyContact,
} from '../services/profileService';
import {
  CurrentDevicePushReadiness,
  getCurrentDevicePushReadinessAsync,
  registerForPushNotificationsAsync,
} from '../services/pushNotificationService';
import {
  DEFAULT_SYSTEM_SETTINGS,
  getSystemSettings,
  subscribeSystemSettings,
  SystemSettings,
} from '../services/systemSettingsService';
import {
  acknowledgeFamilySOS,
  checkSosPushReceipts,
  clearOwnCompletedSOSHistory,
  createUserSOSEvent,
  DEFAULT_USER_SOS_SETTINGS,
  endOwnSOSEvent,
  getFamilyReadinessLabel,
  getSosModeLabel,
  getSOSRequestById,
  getSOSSimulationStatusLabel,
  getUserSOSSimulations,
  getVerifiedFamilySosRecipientStatuses,
  hideOwnSOSHistory,
  HOSPITAL_SIMULATION_PHONE_PLACEHOLDER,
  loadUserSosSettings,
  maskContactNumber,
  sanitizeDialableFamilyPhone,
  saveUserSosSettings,
} from '../services/sosService';
import { sosUserColors, styles } from '../styles/userSOS.styles';
import type { FamilyMember } from '../types';
import type {
  FamilySosRecipientStatus,
  Hospital,
  SOSEmergencyType,
  SOSMode,
  SOSRequest,
  SOSStatus,
  UserSosSettings,
} from '../types/admin';
import {
  cancelSosVibration,
  triggerErrorHaptic,
  triggerLightImpact,
  triggerMediumImpact,
  triggerSelectionHaptic,
  triggerSosAlertHaptic,
  triggerSosConfirmHaptic,
  triggerSosSuccessHaptic,
} from '../utils/haptics';

const HOLD_DURATION_MS = 3000;
const HOLD_TICK_MS = 100;

const EMERGENCY_CATEGORIES: ReadonlyArray<{
  key: SOSEmergencyType;
  label: string;
}> = [
  { key: 'medis', label: 'Kondisi Medis' },
  { key: 'lansia', label: 'Darurat Lansia' },
  { key: 'anak', label: 'Darurat Anak' },
  { key: 'kecelakaan', label: 'Kecelakaan' },
  { key: 'lainnya', label: 'Lainnya' },
];

function formatDateTime(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dateStr;
  }
}

function getStatusPillColors(status: SOSStatus): {
  bg: string;
  text: string;
} {
  switch (status) {
    case 'active':
      return { bg: '#FEE2E2', text: '#B91C1C' };
    case 'responding':
      return { bg: '#FEF3C7', text: '#B45309' };
    case 'resolved':
      return { bg: '#EAF6EE', text: '#15803D' };
    case 'cancelled':
      return { bg: '#F1F5F9', text: '#475569' };
  }
}

export default function UserEmergencySOSScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const activeUserId = user?.id ?? '';
  const { sosId: deepLinkSosId } = useLocalSearchParams<{ sosId?: string }>();
  const handledDeepLinkSosIdRef = useRef<string | null>(null);

  // Foreground-only GPS via existing hook (tidak pernah meminta background location)
  const {
    location,
    permissionStatus,
    isLoading: isLocationLoading,
    errorMessage: locationError,
    fetchCurrentLocation,
  } = useCurrentLocation();

  // Data utama dari Supabase
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [linkedContacts, setLinkedContacts] = useState<
    Record<string, LinkedFamilyContact>
  >({});
  const [recipientStatuses, setRecipientStatuses] = useState<
    Record<string, FamilySosRecipientStatus>
  >({});
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [sosSettings, setSosSettings] = useState<UserSosSettings>(
    DEFAULT_USER_SOS_SETTINGS
  );
  const [systemSettings, setSystemSettings] = useState<SystemSettings>(
    DEFAULT_SYSTEM_SETTINGS
  );
  const [historyRecords, setHistoryRecords] = useState<SOSRequest[]>([]);
  const [deviceReadiness, setDeviceReadiness] =
    useState<CurrentDevicePushReadiness | null>(null);
  const [isRegisteringDevice, setIsRegisteringDevice] =
    useState<boolean>(false);
  const [isCheckingReceipts, setIsCheckingReceipts] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);

  // Mekanisme tahan tombol SOS 3 detik
  const [isHolding, setIsHolding] = useState<boolean>(false);
  const [holdElapsedMs, setHoldElapsedMs] = useState<number>(0);
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdStartRef = useRef<number>(0);

  // Animasi pulse lembut tombol SOS
  const pulseAnim = useRef(new Animated.Value(0)).current;

  // Bottom Sheets
  const [isConfirmVisible, setIsConfirmVisible] = useState<boolean>(false);
  const [isStopConfirmVisible, setIsStopConfirmVisible] =
    useState<boolean>(false);
  const [isSettingsSheetVisible, setIsSettingsSheetVisible] =
    useState<boolean>(false);
  const [isFamilySheetVisible, setIsFamilySheetVisible] =
    useState<boolean>(false);
  const [isHospitalSheetVisible, setIsHospitalSheetVisible] =
    useState<boolean>(false);
  const [isGpsSheetVisible, setIsGpsSheetVisible] = useState<boolean>(false);
  const [isHistorySheetVisible, setIsHistorySheetVisible] =
    useState<boolean>(false);
  const [detailRecord, setDetailRecord] = useState<SOSRequest | null>(null);

  // State pengelolaan riwayat SOS (menu titik tiga & multi-pilih)
  const [isHistoryMenuOpen, setIsHistoryMenuOpen] = useState<boolean>(false);
  const [isHistorySelectMode, setIsHistorySelectMode] =
    useState<boolean>(false);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<string[]>([]);
  const [isManagingHistory, setIsManagingHistory] = useState<boolean>(false);

  // Form Konfirmasi Aktivasi SOS
  const [emergencyType, setEmergencyType] =
    useState<SOSEmergencyType>('medis');
  const [sosNotes, setSosNotes] = useState<string>('');
  const [includeGps, setIncludeGps] = useState<boolean>(true);
  const [hospitalSearch, setHospitalSearch] = useState<string>('');

  // Animasi pulse lembut
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 1450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [pulseAnim]);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const loadAllData = useCallback(
    async (refresh = false) => {
      if (refresh) setIsRefreshing(true);
      else setIsLoading(true);

      try {
        const [
          members,
          hospitalRes,
          historyRes,
          savedSettings,
          linkedMap,
          sysSettingsRes,
          currentDeviceStatus,
        ] = await Promise.all([
          getFamilyMembers(),
          getHospitals({ page: 1, pageSize: 40 }),
          getUserSOSSimulations(),
          activeUserId
            ? loadUserSosSettings(activeUserId)
            : Promise.resolve({ ...DEFAULT_USER_SOS_SETTINGS }),
          activeUserId
            ? getLinkedFamilyMemberContacts()
            : Promise.resolve({} as Record<string, LinkedFamilyContact>),
          getSystemSettings({ forceRefresh: refresh }),
          getCurrentDevicePushReadinessAsync(),
        ]);

        setSystemSettings(sysSettingsRes.settings);
        setDeviceReadiness(currentDeviceStatus);

        setFamilyMembers(members);
        setLinkedContacts(linkedMap);
        const activeHospitals = hospitalRes.hospitals.filter(
          (h) => h.is_active
        );
        setHospitals(activeHospitals);
        setHistoryRecords(historyRes.records);
        setDetailRecord((prev) =>
          prev
            ? (historyRes.records.find((r) => r.id === prev.id) ?? prev)
            : null
        );

        const statuses = activeUserId
          ? await getVerifiedFamilySosRecipientStatuses(members, activeUserId)
          : {};
        setRecipientStatuses(statuses);

        // Kecualikan baris profil akun pengguna sendiri agar tidak memilih diri sendiri sebagai kontak darurat / penerima push
        const selectableMembers = members.filter(
          (m) => !m.userId || m.userId !== activeUserId
        );

        let resolvedPrimaryId = savedSettings.primaryContactMemberId;
        if (
          !resolvedPrimaryId ||
          !selectableMembers.some((m) => m.id === resolvedPrimaryId)
        ) {
          const firstWithPhone =
            selectableMembers.find(
              (m) =>
                Boolean(linkedMap[m.id]?.profilePhoneNumber) ||
                Boolean(m.emergencyContact?.trim())
            ) ??
            selectableMembers[0] ??
            null;
          resolvedPrimaryId = firstWithPhone ? firstWithPhone.id : null;
        }

        let resolvedHospitalId = savedSettings.selectedHospitalId;
        if (
          !resolvedHospitalId ||
          !activeHospitals.some((h) => h.id === resolvedHospitalId)
        ) {
          resolvedHospitalId = activeHospitals[0]?.id ?? null;
        }

        const validSavedRecipients = savedSettings.recipientMemberIds.filter(
          (id) => selectableMembers.some((m) => m.id === id)
        );
        // Secara default, pilih seluruh anggota keluarga terhubung yang telah menyetujui penerimaan notifikasi SOS
        const defaultConsentedLinkedIds = selectableMembers
          .filter(
            (m) =>
              statuses[m.id]?.hasVerifiedAccount && statuses[m.id]?.hasConsent
          )
          .map((m) => m.id);

        const resolvedRecipients =
          validSavedRecipients.length > 0
            ? validSavedRecipients
            : defaultConsentedLinkedIds;

        const nextMergedSettings: UserSosSettings = {
          ...savedSettings,
          primaryContactMemberId: resolvedPrimaryId,
          recipientMemberIds: resolvedRecipients,
          selectedHospitalId: resolvedHospitalId,
        };
        setSosSettings(nextMergedSettings);

        if (
          activeUserId &&
          validSavedRecipients.length === 0 &&
          defaultConsentedLinkedIds.length > 0
        ) {
          void saveUserSosSettings(activeUserId, nextMergedSettings);
        }
      } catch (err: unknown) {
        setFeedback({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Gagal memuat data Emergency SOS.',
        });
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [activeUserId]
  );

  useFocusEffect(
    useCallback(() => {
      void loadAllData(false);
    }, [loadAllData])
  );

  useEffect(() => {
    const unsubSettings = subscribeSystemSettings((next) => {
      setSystemSettings(next);
    });

    // Sinkronisasi real-time perubahan status SOS antar anggota keluarga (aktif / direspons / selesai / dibatalkan)
    const channel = activeUserId
      ? supabase
          .channel(`carefam-sos-sync-${activeUserId.slice(0, 12)}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'sos_requests' },
            () => {
              void loadAllData(true);
            }
          )
          .subscribe()
      : null;

    return () => {
      unsubSettings();
      if (channel) {
        void supabase.removeChannel(channel);
      }
      clearHoldTimer();
      cancelSosVibration();
    };
  }, [activeUserId, loadAllData, clearHoldTimer]);

  const persistSettings = async (next: UserSosSettings) => {
    setSosSettings(next);
    if (activeUserId) {
      await saveUserSosSettings(activeUserId, next);
    }
  };

  // Jika pengguna mengetuk notifikasi SOS dengan parameter sosId, langsung buka detail kejadian SOS tersebut
  useEffect(() => {
    const cleanSosId =
      typeof deepLinkSosId === 'string' ? deepLinkSosId.trim() : '';
    if (!cleanSosId || handledDeepLinkSosIdRef.current === cleanSosId) {
      return;
    }

    const fromHistory = historyRecords.find((r) => r.id === cleanSosId);
    if (fromHistory) {
      handledDeepLinkSosIdRef.current = cleanSosId;
      setDetailRecord(fromHistory);
      return;
    }

    if (!isLoading) {
      handledDeepLinkSosIdRef.current = cleanSosId;
      void getSOSRequestById(cleanSosId).then((fetched) => {
        if (fetched) {
          setDetailRecord(fetched);
        }
      });
    }
  }, [deepLinkSosId, historyRecords, isLoading]);

  const selectableFamilyMembers = useMemo(
    () => familyMembers.filter((m) => !m.userId || m.userId !== activeUserId),
    [familyMembers, activeUserId]
  );

  const primaryMember = useMemo(
    () =>
      selectableFamilyMembers.find(
        (m) => m.id === sosSettings.primaryContactMemberId
      ) ?? null,
    [selectableFamilyMembers, sosSettings.primaryContactMemberId]
  );

  const selectedHospital = useMemo(
    () =>
      hospitals.find((h) => h.id === sosSettings.selectedHospitalId) ?? null,
    [hospitals, sosSettings.selectedHospitalId]
  );

  const linkedFamilyMembers = useMemo(
    () =>
      selectableFamilyMembers.filter(
        (m) => recipientStatuses[m.id]?.hasVerifiedAccount
      ),
    [selectableFamilyMembers, recipientStatuses]
  );

  const readyLinkedMembers = useMemo(
    () =>
      linkedFamilyMembers.filter(
        (m) => recipientStatuses[m.id]?.readinessStatus === 'ready'
      ),
    [linkedFamilyMembers, recipientStatuses]
  );

  const familyNotificationStatusSummary = useMemo(() => {
    if (linkedFamilyMembers.length === 0) {
      return 'Hubungkan akun keluarga';
    }
    if (readyLinkedMembers.length > 0) {
      return `Notifikasi siap (${readyLinkedMembers.length}/${linkedFamilyMembers.length})`;
    }
    const anyMissingPermission = linkedFamilyMembers.some(
      (m) => recipientStatuses[m.id]?.readinessStatus === 'permission_missing'
    );
    const anyUnregistered = linkedFamilyMembers.some(
      (m) => recipientStatuses[m.id]?.readinessStatus === 'device_unregistered'
    );
    if (anyUnregistered) return 'Perangkat belum terdaftar';
    if (anyMissingPermission) return 'Izin notifikasi belum diberikan';
    return 'Perangkat belum terdaftar';
  }, [linkedFamilyMembers, readyLinkedMembers, recipientStatuses]);

  // Kejadian aktif/direspons dari riwayat Supabase (TIDAK pernah diselesaikan otomatis)
  const activeEvents = useMemo(
    () =>
      historyRecords.filter(
        (r) => r.status === 'active' || r.status === 'responding'
      ),
    [historyRecords]
  );
  const ownActiveEvent = useMemo(
    () =>
      activeEvents.find((r) => r.user_id === activeUserId) ?? null,
    [activeEvents, activeUserId]
  );
  const latestActiveEvent = ownActiveEvent ?? activeEvents[0] ?? null;

  const deletableOwnHistory = useMemo(
    () =>
      historyRecords.filter(
        (r) =>
          r.user_id === activeUserId &&
          (r.status === 'resolved' || r.status === 'cancelled')
      ),
    [historyRecords, activeUserId]
  );

  const filteredHospitals = useMemo(() => {
    const q = hospitalSearch.trim().toLowerCase();
    if (!q) return hospitals;
    return hospitals.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.address.toLowerCase().includes(q) ||
        (h.city && h.city.toLowerCase().includes(q)) ||
        h.facility_type.toLowerCase().includes(q)
    );
  }, [hospitals, hospitalSearch]);

  // ===== HANDLER TOMBOL UTAMA DINAMIS (SOS <-> STOP / AKHIRI SOS) =====
  const handleMainButtonPressIn = () => {
    if (isSubmitting) return;

    // Jika SOS milik pengguna sedang aktif -> tidak boleh membuat kejadian baru; buka dialog Akhiri SOS
    if (ownActiveEvent) {
      return;
    }

    void triggerLightImpact();
    setIsHolding(true);
    setHoldElapsedMs(0);
    holdStartRef.current = Date.now();
    clearHoldTimer();

    holdTimerRef.current = setInterval(() => {
      const elapsed = Date.now() - holdStartRef.current;
      if (elapsed >= HOLD_DURATION_MS) {
        clearHoldTimer();
        setHoldElapsedMs(HOLD_DURATION_MS);
        setIsHolding(false);
        void triggerSosAlertHaptic();
        setIsConfirmVisible(true);
      } else {
        setHoldElapsedMs(elapsed);
      }
    }, HOLD_TICK_MS);
  };

  const handleMainButtonPressOut = () => {
    if (ownActiveEvent) return;
    if (!isHolding) return;
    clearHoldTimer();
    const elapsed = Date.now() - holdStartRef.current;
    setIsHolding(false);
    setHoldElapsedMs(0);

    if (elapsed < HOLD_DURATION_MS) {
      setFeedback({
        type: 'info',
        text: 'Tahan tombol SOS selama 3 detik untuk membuka konfirmasi.',
      });
    }
  };

  const handleMainButtonPress = () => {
    if (isSubmitting) return;
    if (ownActiveEvent) {
      void triggerMediumImpact();
      setIsStopConfirmVisible(true);
    }
  };

  const getMemberEffectiveContact = useCallback(
    (
      member: FamilyMember | null
    ): { phone: string | null; source: 'emergency' | 'linked_profile' | 'none' } => {
      if (!member) return { phone: null, source: 'none' };
      // Untuk akun keluarga terhubung, prioritaskan nomor telepon terbaru dari profil akun CareFam-nya
      const linked = linkedContacts[member.id];
      if (linked?.profilePhoneNumber) {
        return { phone: linked.profilePhoneNumber, source: 'linked_profile' };
      }
      if (member.emergencyContact?.trim()) {
        return { phone: member.emergencyContact.trim(), source: 'emergency' };
      }
      return { phone: null, source: 'none' };
    },
    [linkedContacts]
  );

  // ===== MODE SOS & DIALER KONTAK KELUARGA =====
  // Dialer telepon HANYA diizinkan pada mode 'active' (TIDAK pernah pada 'simulation', 'family_test', maupun untuk rumah sakit)
  const effectiveSosMode: SOSMode =
    systemSettings.sosGlobalSimulationMode && sosSettings.sosMode === 'active'
      ? 'family_test'
      : sosSettings.sosMode;
  const isDialerBlocked =
    effectiveSosMode !== 'active' || systemSettings.sosGlobalSimulationMode;

  const handleRegisterCurrentDevice = async () => {
    if (isRegisteringDevice) return;
    void triggerLightImpact();
    setIsRegisteringDevice(true);
    try {
      const reg = await registerForPushNotificationsAsync({
        forceRefresh: true,
      });
      await loadAllData(true);
      setFeedback({
        type: reg.status === 'registered' ? 'info' : 'error',
        text: reg.message,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal mendaftarkan perangkat untuk notifikasi push.',
      });
    } finally {
      setIsRegisteringDevice(false);
    }
  };

  const handleCheckDetailReceipts = async (record: SOSRequest) => {
    if (isCheckingReceipts) return;
    setIsCheckingReceipts(true);
    try {
      const res = await checkSosPushReceipts(record.id);
      await loadAllData(true);
      setFeedback({
        type: res.errorCount > 0 ? 'error' : 'info',
        text: res.message,
      });
    } finally {
      setIsCheckingReceipts(false);
    }
  };

  const handleCallPrimaryFamily = async () => {
    if (isDialerBlocked) {
      setFeedback({
        type: 'info',
        text: systemSettings.sosGlobalSimulationMode
          ? 'Mode Simulasi Global diaktifkan oleh Admin. Dialer keluarga dinonaktifkan.'
          : `${getSosModeLabel(effectiveSosMode)} aktif. Dialer telepon dinonaktifkan pada mode ini.`,
      });
      return;
    }

    if (!primaryMember) {
      setIsFamilySheetVisible(true);
      return;
    }

    const effectiveContact = getMemberEffectiveContact(primaryMember);
    const dialable = sanitizeDialableFamilyPhone(effectiveContact.phone);
    if (!dialable) {
      setFeedback({
        type: 'error',
        text: `Nomor kontak darurat "${primaryMember.name}" belum valid.`,
      });
      return;
    }

    const telUrl = `tel:${dialable}`;
    try {
      const supported = await Linking.canOpenURL(telUrl);
      if (!supported) {
        setFeedback({
          type: 'error',
          text: 'Perangkat tidak mendukung pembukaan dialer telepon.',
        });
        return;
      }
      await Linking.openURL(telUrl);
    } catch {
      setFeedback({
        type: 'error',
        text: 'Gagal membuka dialer untuk kontak keluarga.',
      });
    }
  };

  // ===== AKTIVASI KEJADIAN SOS SETELAH KONFIRMASI =====
  const handleConfirmActivateSos = async () => {
    if (ownActiveEvent) {
      setIsConfirmVisible(false);
      setIsStopConfirmVisible(true);
      setFeedback({
        type: 'info',
        text: 'Masih terdapat kejadian SOS aktif milik Anda. Akhiri kejadian aktif terlebih dahulu.',
      });
      return;
    }

    void triggerSosConfirmHaptic();
    setIsSubmitting(true);
    setFeedback(null);

    try {
      let resolvedLat: number | null = null;
      let resolvedLng: number | null = null;
      let resolvedAcc: number | null = null;
      let usedGps = false;

      if (includeGps) {
        if (
          permissionStatus === Location.PermissionStatus.GRANTED &&
          location
        ) {
          resolvedLat = location.coords.latitude;
          resolvedLng = location.coords.longitude;
          resolvedAcc = location.coords.accuracy ?? null;
          usedGps = true;
        } else {
          try {
            const perm = await Location.requestForegroundPermissionsAsync();
            if (perm.status === Location.PermissionStatus.GRANTED) {
              const pos = await Location.getCurrentPositionAsync({
                accuracy: Location.Accuracy.Balanced,
              });
              resolvedLat = pos.coords.latitude;
              resolvedLng = pos.coords.longitude;
              resolvedAcc = pos.coords.accuracy ?? null;
              usedGps = true;
            }
          } catch {
            usedGps = false;
          }
        }
      }

      // Sertakan SELURUH anggota keluarga terhubung dalam family_id yang sama (bukan hanya kontak utama)
      const allLinkedIds = linkedFamilyMembers.map((m) => m.id);

      const result = await createUserSOSEvent({
        primaryContactName: primaryMember ? primaryMember.name : null,
        primaryContactRelation: primaryMember
          ? primaryMember.relationship
          : null,
        recipientMemberIds: allLinkedIds,
        selectedHospitalId: selectedHospital ? selectedHospital.id : null,
        selectedHospitalName: selectedHospital ? selectedHospital.name : null,
        emergencyType,
        userNotes: sosNotes.trim() || null,
        latitude: resolvedLat,
        longitude: resolvedLng,
        locationAccuracy: resolvedAcc,
        locationUsed: usedGps,
        sosMode: effectiveSosMode,
        isTestMode: effectiveSosMode !== 'active',
      });

      setIsConfirmVisible(false);
      setSosNotes('');
      void triggerSosSuccessHaptic();
      await loadAllData(true);

      // Tampilkan hasil jujur yang memisahkan pencatatan database vs pengiriman push sebenarnya
      const feedbackType: 'info' | 'error' =
        result.pushAttempted && !result.pushSucceeded ? 'error' : 'info';
      setFeedback({
        type: feedbackType,
        text: `${result.storageMessage} ${result.pushStatusMessage}`,
      });

      // Hanya tawarkan dialer ke kontak keluarga pada mode 'active' (TIDAK pada simulation / family_test / rumah sakit)
      if (effectiveSosMode === 'active' && !isDialerBlocked && primaryMember) {
        const effectivePhone = getMemberEffectiveContact(primaryMember).phone;
        const dialable = sanitizeDialableFamilyPhone(effectivePhone);
        if (dialable && Platform.OS !== 'web') {
          Alert.alert(
            'Hubungi Kontak Keluarga',
            `Buka dialer untuk menghubungi ${primaryMember.name} (${maskContactNumber(effectivePhone)})?`,
            [
              { text: 'Nanti', style: 'cancel' },
              {
                text: 'Buka Dialer',
                onPress: () => {
                  void Linking.openURL(`tel:${dialable}`);
                },
              },
            ]
          );
        }
      }
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal mengaktifkan Emergency SOS.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResolveOrCancelSos = async (
    record: SOSRequest,
    nextStatus: 'resolved' | 'cancelled'
  ) => {
    void triggerMediumImpact();
    setIsSubmitting(true);
    try {
      const result = await endOwnSOSEvent(record, nextStatus);
      setIsStopConfirmVisible(false);
      setDetailRecord(null);
      await loadAllData(true);
      void triggerSosSuccessHaptic();
      setFeedback({
        type: 'info',
        text:
          nextStatus === 'resolved'
            ? `Kejadian SOS ditandai selesai. ${result.familyNoticeMessage}`
            : `Kejadian SOS dibatalkan. ${result.familyNoticeMessage}`,
      });
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Gagal memperbarui status SOS.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // ===== PENGELOLAAN RIWAYAT SOS (SOFT DELETE MILIK SENDIRI) =====
  const resetHistorySelectionState = () => {
    setIsHistoryMenuOpen(false);
    setIsHistorySelectMode(false);
    setSelectedHistoryIds([]);
  };

  const confirmAction = (
    title: string,
    message: string,
    confirmLabel: string,
    onConfirm: () => void
  ) => {
    if (Platform.OS === 'web') {
      const ok =
        typeof window !== 'undefined'
          ? window.confirm(`${title}\n\n${message}`)
          : true;
      if (ok) onConfirm();
      return;
    }

    Alert.alert(title, message, [
      { text: 'Batal', style: 'cancel' },
      { text: confirmLabel, style: 'destructive', onPress: onConfirm },
    ]);
  };

  const executeHideRecords = async (records: readonly SOSRequest[]) => {
    setIsManagingHistory(true);
    try {
      const { hiddenCount } = await hideOwnSOSHistory(records);
      resetHistorySelectionState();
      await loadAllData(true);
      setFeedback({
        type: 'info',
        text: `${hiddenCount} riwayat SOS berhasil dihapus dari daftar Anda.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Gagal menghapus riwayat SOS.',
      });
    } finally {
      setIsManagingHistory(false);
    }
  };

  const handleDeleteSingleHistory = (item: SOSRequest) => {
    if (item.status === 'active' || item.status === 'responding') {
      setFeedback({
        type: 'error',
        text: 'Riwayat SOS yang masih aktif tidak dapat dihapus.',
      });
      return;
    }

    confirmAction(
      'Hapus Riwayat SOS',
      'Riwayat ini akan dihapus dari daftar Anda. Catatan pemantauan sistem tetap terjaga.',
      'Hapus',
      () => {
        void executeHideRecords([item]);
      }
    );
  };

  const handleDeleteSelectedHistory = () => {
    const selectedRecords = deletableOwnHistory.filter((item) =>
      selectedHistoryIds.includes(item.id)
    );
    if (selectedRecords.length === 0) return;

    confirmAction(
      `Hapus ${selectedRecords.length} Riwayat Terpilih`,
      'Riwayat yang dipilih akan dihapus dari daftar Anda. Kejadian aktif tidak terpengaruh.',
      'Hapus Terpilih',
      () => {
        void executeHideRecords(selectedRecords);
      }
    );
  };

  const handleClearCompletedHistory = () => {
    if (deletableOwnHistory.length === 0) return;
    setIsHistoryMenuOpen(false);

    confirmAction(
      'Bersihkan Riwayat Selesai',
      `Hapus ${deletableOwnHistory.length} riwayat SOS yang sudah selesai atau dibatalkan dari daftar Anda? Kejadian aktif tetap dipertahankan.`,
      'Bersihkan',
      () => {
        void (async () => {
          setIsManagingHistory(true);
          try {
            const { hiddenCount } =
              await clearOwnCompletedSOSHistory(historyRecords);
            resetHistorySelectionState();
            await loadAllData(true);
            setFeedback({
              type: 'info',
              text: `${hiddenCount} riwayat selesai berhasil dibersihkan dari daftar Anda.`,
            });
          } catch (err: unknown) {
            setFeedback({
              type: 'error',
              text:
                err instanceof Error
                  ? err.message
                  : 'Gagal membersihkan riwayat selesai.',
            });
          } finally {
            setIsManagingHistory(false);
          }
        })();
      }
    );
  };

  const toggleHistorySelection = (id: string) => {
    setSelectedHistoryIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleAcknowledgeSos = async (record: SOSRequest) => {
    void triggerSelectionHaptic();
    try {
      const updated = await acknowledgeFamilySOS(
        record.id,
        'Menerima notifikasi SOS dan sedang memeriksa kondisi keluarga'
      );
      if (updated) {
        setDetailRecord(updated);
      }
      await loadAllData(true);
      setFeedback({
        type: 'info',
        text: 'Respons keluarga tercatat pada kejadian SOS.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal mencatat respons keluarga.',
      });
    }
  };

  const toggleRecipientMember = (memberId: string) => {
    const exists = sosSettings.recipientMemberIds.includes(memberId);
    const nextRecipients = exists
      ? sosSettings.recipientMemberIds.filter((id) => id !== memberId)
      : [...sosSettings.recipientMemberIds, memberId];
    void persistSettings({
      ...sosSettings,
      recipientMemberIds: nextRecipients,
    });
  };

  const holdProgressRatio = Math.min(1, holdElapsedMs / HOLD_DURATION_MS);
  const secondsLeft = Math.max(
    1,
    Math.ceil((HOLD_DURATION_MS - holdElapsedMs) / 1000)
  );

  const pulseScaleOuter = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1.07],
  });
  const pulseOpacityOuter = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.42, 0.12],
  });

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  const hasValidFamilyDial = Boolean(
    primaryMember &&
      sanitizeDialableFamilyPhone(
        getMemberEffectiveContact(primaryMember).phone
      )
  );

  const locationOneLineText = isLocationLoading
    ? 'Mengambil lokasi perangkat...'
    : location
      ? `Lokasi GPS siap (${location.coords.latitude.toFixed(4)}, ${location.coords.longitude.toFixed(4)})`
      : `Lokasi GPS • ${getPermissionStatusLabel(permissionStatus)}`;

  return (
    <View style={styles.container}>
      {/* Header Ringkas: Kembali, Judul + Status Mode, Ikon Pengaturan */}
      <View style={styles.headerOuterShadow}>
        <LinearGradient
          colors={['#FEE2E2', '#FFF3F4', '#FFFFFF']}
          locations={[0, 0.56, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.headerGradient,
            { paddingTop: Math.max(insets.top + 10, 18) },
          ]}
        >
          <View pointerEvents="none" style={styles.orbTopRight} />
          <View pointerEvents="none" style={styles.orbBottomLeft} />

          <View style={styles.headerRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              onPress={handleBack}
              style={styles.headerIconBtn}
            >
              <Ionicons
                name="chevron-back"
                size={20}
                color={sosUserColors.primary}
              />
            </Pressable>

            <View style={styles.headerCenter}>
              <View style={styles.headerTitleRow}>
                <Text style={styles.headerTitle}>Emergency SOS</Text>
                <View
                  style={[
                    styles.headerModeChip,
                    effectiveSosMode === 'active' && styles.headerModeChipLive,
                  ]}
                >
                  <Text
                    style={[
                      styles.headerModeChipText,
                      effectiveSosMode === 'active' &&
                        styles.headerModeChipTextLive,
                    ]}
                  >
                    {effectiveSosMode === 'simulation'
                      ? 'Simulasi SOS'
                      : effectiveSosMode === 'family_test'
                        ? 'Uji Notifikasi'
                        : 'SOS Aktif'}
                  </Text>
                </View>
              </View>
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                {effectiveSosMode === 'simulation'
                  ? 'Hanya mencatat kejadian • Tanpa push'
                  : effectiveSosMode === 'family_test'
                    ? 'Push keluarga [SIMULASI] • Tanpa dialer & RS'
                    : 'Notifikasi seluruh keluarga • RS simulasi'}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Pengaturan Emergency SOS"
              onPress={() => {
                void triggerLightImpact();
                setIsSettingsSheetVisible(true);
              }}
              style={styles.headerIconBtn}
            >
              <Ionicons
                name="settings-outline"
                size={20}
                color={sosUserColors.primary}
              />
            </Pressable>
          </View>
        </LinearGradient>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 28, 36) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void loadAllData(true);
            }}
            colors={[sosUserColors.danger]}
            tintColor={sosUserColors.danger}
          />
        }
      >
        {/* Indikator Ringkas Kejadian SOS Aktif Sebelumnya (Terpisah dari Konfigurasi Saat Ini) */}
        {latestActiveEvent ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Buka detail kejadian SOS aktif"
            onPress={() => {
              void triggerLightImpact();
              setDetailRecord(latestActiveEvent);
            }}
            style={styles.activeIndicatorPill}
          >
            <View style={styles.activeIndicatorLeft}>
              <View style={styles.activeIndicatorDot} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.activeIndicatorTitle} numberOfLines={1}>
                  {activeEvents.length > 1
                    ? `${activeEvents.length} Kejadian SOS Masih Aktif`
                    : `Kejadian SOS ${getSOSSimulationStatusLabel(latestActiveEvent.status)}`}
                </Text>
                <Text style={styles.activeIndicatorSub} numberOfLines={1}>
                  Riwayat {formatDateTime(latestActiveEvent.created_at)} •{' '}
                  {latestActiveEvent.primary_contact_name ||
                    latestActiveEvent.family_member_name ||
                    latestActiveEvent.caller_name}
                </Text>
              </View>
            </View>

            <View style={styles.activeIndicatorAction}>
              <Text style={styles.activeIndicatorActionText}>Kelola</Text>
              <Ionicons
                name="chevron-forward"
                size={13}
                color={sosUserColors.dangerDark}
              />
            </View>
          </Pressable>
        ) : null}

        {/* FOKUS UTAMA: SATU TOMBOL DINAMIS (SOS <-> STOP / AKHIRI SOS) */}
        <View style={styles.sosFocusStage}>
          <View style={styles.sosButtonStage}>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.pulseRingOuter,
                ownActiveEvent && styles.pulseRingOuterActive,
                {
                  transform: [{ scale: pulseScaleOuter }],
                  opacity: pulseOpacityOuter,
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.pulseRingInner,
                ownActiveEvent && styles.pulseRingInnerActive,
              ]}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                ownActiveEvent
                  ? 'Akhiri kejadian Emergency SOS aktif'
                  : 'Tahan 3 detik untuk mengaktifkan Emergency SOS'
              }
              onPress={handleMainButtonPress}
              onPressIn={handleMainButtonPressIn}
              onPressOut={handleMainButtonPressOut}
              disabled={isSubmitting}
              style={({ pressed }) => [
                styles.sosCirclePressable,
                ownActiveEvent && styles.sosCirclePressableActive,
                pressed && { transform: [{ scale: 0.96 }] },
              ]}
            >
              <LinearGradient
                colors={
                  ownActiveEvent
                    ? ['#0B2039', '#16355B', '#1E4675']
                    : isHolding
                      ? ['#991B1B', '#DC2626']
                      : ['#EF4444', '#DC2626', '#B91C1C']
                }
                start={{ x: 0.2, y: 0 }}
                end={{ x: 0.8, y: 1 }}
                style={styles.sosCircleGradient}
              >
                <Ionicons
                  name={
                    ownActiveEvent
                      ? 'stop-circle-outline'
                      : 'alert-circle-outline'
                  }
                  size={26}
                  color="#FFFFFF"
                />
                <Text style={styles.sosCircleTitle}>
                  {ownActiveEvent ? 'STOP' : 'SOS'}
                </Text>
                <Text style={styles.sosCircleHint}>
                  {ownActiveEvent
                    ? 'Akhiri SOS'
                    : isHolding
                      ? `Tahan ${secondsLeft} dtk...`
                      : 'Tahan 3 detik'}
                </Text>
              </LinearGradient>
            </Pressable>
          </View>

          {!ownActiveEvent ? (
            <View style={styles.holdProgressTrack}>
              <View
                style={[
                  styles.holdProgressFill,
                  { width: `${Math.round(holdProgressRatio * 100)}%` },
                ]}
              />
            </View>
          ) : null}

          <Text style={styles.sosCaption}>
            {ownActiveEvent
              ? 'SOS sedang aktif. Tekan STOP untuk mengakhiri atau membatalkan kejadian aktif.'
              : 'Tahan tombol selama 3 detik untuk membuka konfirmasi aktivasi.'}
          </Text>
        </View>

        {feedback ? (
          <View
            style={[
              styles.feedbackPill,
              feedback.type === 'error' && styles.feedbackPillError,
            ]}
          >
            <Ionicons
              name={
                feedback.type === 'error'
                  ? 'alert-circle-outline'
                  : 'information-circle-outline'
              }
              size={16}
              color={
                feedback.type === 'error'
                  ? sosUserColors.danger
                  : sosUserColors.secondary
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

        {/* DUA CARD TUJUAN BERDAMPINGAN (KETUK CARD UNTUK BUKA BOTTOM SHEET) */}
        <View style={styles.destinationsRow}>
          {/* A. KELUARGA */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Atur kontak darurat keluarga"
            onPress={() => {
              void triggerLightImpact();
              setIsFamilySheetVisible(true);
            }}
            style={({ pressed }) => [
              styles.destinationCard,
              pressed && { opacity: 0.9 },
            ]}
          >
            <View>
              <View style={styles.destTopRow}>
                <View style={styles.destIconBoxBlue}>
                  <Ionicons
                    name="people-outline"
                    size={17}
                    color={sosUserColors.secondary}
                  />
                </View>

                {/* Akses Panggilan Keluarga Langsung (Hanya Non-Test Mode & Nomor Keluarga Valid) */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Hubungi kontak keluarga via dialer"
                  hitSlop={6}
                  onPress={(e) => {
                    e.stopPropagation();
                    void handleCallPrimaryFamily();
                  }}
                  style={[
                    styles.quickCallBtn,
                    (isDialerBlocked || !hasValidFamilyDial) &&
                      styles.quickCallBtnDisabled,
                  ]}
                >
                  <Ionicons
                    name="call-outline"
                    size={15}
                    color={
                      isDialerBlocked || !hasValidFamilyDial
                        ? sosUserColors.muted
                        : '#FFFFFF'
                    }
                  />
                </Pressable>
              </View>

              <Text style={styles.destCategoryLabel}>Keluarga</Text>
              <Text style={styles.destPrimaryTitle} numberOfLines={1}>
                {primaryMember ? primaryMember.name : 'Grup Keluarga'}
              </Text>
              <Text style={styles.destSubMeta} numberOfLines={1}>
                {familyNotificationStatusSummary}
              </Text>
            </View>

            <View style={styles.destFooterHint}>
              <Text style={styles.destFooterHintText}>Ubah kontak</Text>
              <Ionicons
                name="chevron-forward"
                size={13}
                color={sosUserColors.secondary}
              />
            </View>
          </Pressable>

          {/* B. RUMAH SAKIT (STRICT SIMULASI — ZERO DIALER / ZERO EXTERNAL CALL) */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih rumah sakit tujuan simulasi"
            onPress={() => {
              void triggerLightImpact();
              setIsHospitalSheetVisible(true);
            }}
            style={({ pressed }) => [
              styles.destinationCard,
              pressed && { opacity: 0.9 },
            ]}
          >
            <View>
              <View style={styles.destTopRow}>
                <View style={styles.destIconBoxRed}>
                  <Ionicons
                    name="medkit-outline"
                    size={17}
                    color={sosUserColors.danger}
                  />
                </View>
                <View style={styles.simBadge}>
                  <Text style={styles.simBadgeText}>SIMULASI</Text>
                </View>
              </View>

              <Text style={styles.destCategoryLabel}>Rumah Sakit</Text>
              <Text style={styles.destPrimaryTitle} numberOfLines={1}>
                {selectedHospital ? selectedHospital.name : 'Pilih Faskes'}
              </Text>
              <Text style={styles.destSubMeta} numberOfLines={1}>
                {HOSPITAL_SIMULATION_PHONE_PLACEHOLDER}
              </Text>
            </View>

            <View style={styles.destFooterHint}>
              <Text style={styles.destFooterSimText}>Pilih RS</Text>
              <Ionicons
                name="chevron-forward"
                size={13}
                color={sosUserColors.muted}
              />
            </View>
          </Pressable>
        </View>

        {/* SATU INSET RINGKAS: BARIS LOKASI (1 BARIS) & MENU RIWAYAT SOS */}
        <View style={styles.utilityCard}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Buka detail lokasi GPS"
            onPress={() => {
              void triggerLightImpact();
              setIsGpsSheetVisible(true);
            }}
            style={[styles.utilityRow, styles.utilityRowDivider]}
          >
            <View style={styles.utilityRowLeft}>
              <View style={styles.utilityIconWrap}>
                <Ionicons
                  name="location-outline"
                  size={16}
                  color={sosUserColors.secondary}
                />
              </View>
              <Text style={styles.utilityRowText} numberOfLines={1}>
                {locationOneLineText}
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={sosUserColors.muted}
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Buka daftar riwayat Emergency SOS"
            onPress={() => {
              void triggerLightImpact();
              setIsHistorySheetVisible(true);
            }}
            style={styles.utilityRow}
          >
            <View style={styles.utilityRowLeft}>
              <View style={styles.utilityIconWrap}>
                <Ionicons
                  name="time-outline"
                  size={16}
                  color={sosUserColors.primary}
                />
              </View>
              <Text style={styles.utilityRowText}>Riwayat SOS</Text>
            </View>

            <View style={styles.utilityRightMeta}>
              <Text style={styles.utilityCountText}>
                {isLoading ? '...' : `${historyRecords.length} catatan`}
              </Text>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={sosUserColors.muted}
              />
            </View>
          </Pressable>
        </View>
      </ScrollView>

      {/* BOTTOM SHEET 1: PENGATURAN SOS (MODE PENGUJIAN & CONSENT NOTIFIKASI) */}
      <Modal
        visible={isSettingsSheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsSettingsSheetVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setIsSettingsSheetVisible(false)}
        >
          <Pressable
            style={[
              styles.sheetBox,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Pengaturan Emergency SOS</Text>
              <Pressable
                hitSlop={8}
                onPress={() => setIsSettingsSheetVisible(false)}
              >
                <Ionicons name="close" size={22} color={sosUserColors.primary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={styles.fieldLabel}>Mode Emergency SOS</Text>
              {(
                [
                  {
                    key: 'simulation' as SOSMode,
                    title: 'Simulasi SOS',
                    desc: 'Hanya mencatat kejadian ke database tanpa mengirim push maupun panggilan.',
                  },
                  {
                    key: 'family_test' as SOSMode,
                    title: 'Uji Notifikasi Keluarga',
                    desc: 'Mengirim push nyata berlabel [SIMULASI] ke anggota keluarga yang bersedia. Tanpa dialer & tanpa hubungi RS.',
                  },
                  {
                    key: 'active' as SOSMode,
                    title: 'SOS Aktif',
                    desc: 'Mengirim notifikasi darurat ke seluruh anggota keluarga terdaftar. Rumah sakit tetap simulasi.',
                  },
                ] as const
              ).map((option) => {
                const selected = sosSettings.sosMode === option.key;
                return (
                  <Pressable
                    key={option.key}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void triggerSelectionHaptic();
                      void persistSettings({
                        ...sosSettings,
                        sosMode: option.key,
                        isTestMode: option.key !== 'active',
                      });
                    }}
                    style={[
                      styles.pickerRowCard,
                      selected && styles.pickerRowCardActive,
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pickerRowTitle}>{option.title}</Text>
                      <Text style={styles.pickerRowSub}>{option.desc}</Text>
                    </View>
                    <Ionicons
                      name={selected ? 'radio-button-on' : 'radio-button-off'}
                      size={20}
                      color={
                        selected
                          ? sosUserColors.primary
                          : sosUserColors.muted
                      }
                    />
                  </Pressable>
                );
              })}

              <View style={[styles.settingRowCard, { marginTop: 4 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickerRowTitle}>
                    Terima Notifikasi SOS Keluarga
                  </Text>
                  <Text style={styles.pickerRowSub}>
                    Izinkan perangkat Anda menerima notifikasi SOS dan pengujian
                    dari anggota grup keluarga.
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Izinkan terima notifikasi SOS keluarga"
                  value={sosSettings.sosNotificationsConsent}
                  onValueChange={(val) => {
                    void triggerSelectionHaptic();
                    void persistSettings({
                      ...sosSettings,
                      sosNotificationsConsent: val,
                    });
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                  thumbColor={
                    sosSettings.sosNotificationsConsent
                      ? sosUserColors.primary
                      : '#F8FAFC'
                  }
                />
              </View>

              {/* Status Kesiapan Perangkat Ini untuk Menerima Push */}
              <View style={styles.modalSummaryBox}>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLineLabel}>Perangkat Ini</Text>
                  <Text
                    style={[
                      styles.summaryLineValue,
                      {
                        color:
                          deviceReadiness?.status === 'ready'
                            ? sosUserColors.success
                            : sosUserColors.warning,
                      },
                    ]}
                  >
                    {deviceReadiness?.label || 'Memeriksa perangkat...'}
                  </Text>
                </View>
                {deviceReadiness?.detail ? (
                  <Text style={styles.sectionSubtitle}>
                    {deviceReadiness.detail}
                  </Text>
                ) : null}
                {deviceReadiness?.canRegister ? (
                  <Pressable
                    disabled={isRegisteringDevice}
                    onPress={() => {
                      void handleRegisterCurrentDevice();
                    }}
                    style={[styles.softActionBtn, { marginTop: 4 }]}
                  >
                    {isRegisteringDevice ? (
                      <ActivityIndicator
                        size="small"
                        color={sosUserColors.primary}
                      />
                    ) : (
                      <>
                        <Ionicons
                          name="notifications-outline"
                          size={16}
                          color={sosUserColors.primary}
                        />
                        <Text style={styles.softActionBtnText}>
                          {deviceReadiness.status === 'ready'
                            ? 'Perbarui Registrasi Perangkat'
                            : 'Daftarkan Perangkat'}
                        </Text>
                      </>
                    )}
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                style={styles.navyPrimaryBtn}
                onPress={() => setIsSettingsSheetVisible(false)}
              >
                <Text style={styles.navyPrimaryBtnText}>Tutup</Text>
              </Pressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* BOTTOM SHEET 2: DETAIL GPS (HANYA TAMPIL SAAT BARIS LOKASI DITEKAN) */}
      <Modal
        visible={isGpsSheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsGpsSheetVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setIsGpsSheetVisible(false)}
        >
          <Pressable
            style={[
              styles.sheetBox,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Detail Lokasi GPS</Text>
              <Pressable
                hitSlop={8}
                onPress={() => setIsGpsSheetVisible(false)}
              >
                <Ionicons name="close" size={22} color={sosUserColors.primary} />
              </Pressable>
            </View>

            <View style={styles.modalSummaryBox}>
              <View style={styles.summaryLine}>
                <Text style={styles.summaryLineLabel}>Status Izin</Text>
                <Text style={styles.summaryLineValue}>
                  {getPermissionStatusLabel(permissionStatus)}
                </Text>
              </View>
              <View style={styles.summaryLine}>
                <Text style={styles.summaryLineLabel}>Latitude</Text>
                <Text style={styles.summaryLineValue}>
                  {location ? location.coords.latitude.toFixed(6) : 'Belum tersedia'}
                </Text>
              </View>
              <View style={styles.summaryLine}>
                <Text style={styles.summaryLineLabel}>Longitude</Text>
                <Text style={styles.summaryLineValue}>
                  {location ? location.coords.longitude.toFixed(6) : 'Belum tersedia'}
                </Text>
              </View>
              <View style={styles.summaryLine}>
                <Text style={styles.summaryLineLabel}>Akurasi</Text>
                <Text style={styles.summaryLineValue}>
                  {location && typeof location.coords.accuracy === 'number'
                    ? `±${Math.round(location.coords.accuracy)} meter`
                    : '-'}
                </Text>
              </View>
            </View>

            {locationError ? (
              <Text
                style={[
                  styles.sectionSubtitle,
                  { color: sosUserColors.danger, marginBottom: 10 },
                ]}
              >
                {locationError}
              </Text>
            ) : null}

            <Pressable
              disabled={isLocationLoading}
              onPress={() => {
                void triggerLightImpact();
                void fetchCurrentLocation();
              }}
              style={styles.navyPrimaryBtn}
            >
              {isLocationLoading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="locate-outline" size={17} color="#FFFFFF" />
                  <Text style={styles.navyPrimaryBtnText}>
                    {location ? 'Perbarui Lokasi GPS' : 'Ambil Lokasi GPS'}
                  </Text>
                </>
              )}
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* BOTTOM SHEET 3: KONTAK DARURAT & PENERIMA PUSH KELUARGA */}
      <Modal
        visible={isFamilySheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsFamilySheetVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setIsFamilySheetVisible(false)}
        >
          <Pressable
            style={[
              styles.sheetBox,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Kontak & Notifikasi Keluarga</Text>
              <Pressable
                hitSlop={8}
                onPress={() => setIsFamilySheetVisible(false)}
              >
                <Ionicons name="close" size={22} color={sosUserColors.primary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {selectableFamilyMembers.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>
                    Belum ada anggota keluarga lain yang terhubung. Tambahkan
                    atau undang anggota di menu Keluarga.
                  </Text>
                  <Pressable
                    style={[
                      styles.navyPrimaryBtn,
                      { paddingHorizontal: 18, marginTop: 6 },
                    ]}
                    onPress={() => {
                      setIsFamilySheetVisible(false);
                      router.push('/family');
                    }}
                  >
                    <Text style={styles.navyPrimaryBtnText}>
                      Buka Menu Keluarga
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <Text style={styles.fieldLabel}>
                    Kontak Darurat Utama (Untuk Dialer)
                  </Text>
                  {selectableFamilyMembers.map((member) => {
                    const isPrimary =
                      sosSettings.primaryContactMemberId === member.id;
                    const effective = getMemberEffectiveContact(member);
                    return (
                      <Pressable
                        key={`primary-${member.id}`}
                        onPress={() => {
                          void triggerSelectionHaptic();
                          void persistSettings({
                            ...sosSettings,
                            primaryContactMemberId: member.id,
                          });
                        }}
                        style={[
                          styles.pickerRowCard,
                          isPrimary && styles.pickerRowCardActive,
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.pickerRowTitle}>
                            {member.name} ({member.relationship})
                          </Text>
                          <Text style={styles.pickerRowSub}>
                            {effective.source === 'emergency'
                              ? maskContactNumber(effective.phone)
                              : effective.source === 'linked_profile'
                                ? `${maskContactNumber(effective.phone)} • Nomor akun keluarga (belum diverifikasi)`
                                : 'Nomor kontak belum diisi'}
                          </Text>
                        </View>
                        <Ionicons
                          name={
                            isPrimary
                              ? 'radio-button-on'
                              : 'radio-button-off'
                          }
                          size={20}
                          color={
                            isPrimary
                              ? sosUserColors.primary
                              : sosUserColors.muted
                          }
                        />
                      </Pressable>
                    );
                  })}

                  <Text style={[styles.fieldLabel, { marginTop: 10 }]}>
                    Status Notifikasi Anggota Grup Keluarga
                  </Text>
                  <Text style={[styles.sectionSubtitle, { marginBottom: 8 }]}>
                    Saat SOS diaktifkan pada mode Uji Notifikasi Keluarga atau
                    SOS Aktif, notifikasi otomatis dikirim ke seluruh anggota
                    grup yang statusnya Notifikasi siap.
                  </Text>

                  {selectableFamilyMembers.map((member) => {
                    const status = recipientStatuses[member.id];
                    const readiness = status?.readinessStatus ?? 'no_account';
                    const statusLabel =
                      readiness === 'ready' && (status?.activeDeviceCount ?? 0) > 1
                        ? `${getFamilyReadinessLabel(readiness)} (${status?.activeDeviceCount} perangkat)`
                        : getFamilyReadinessLabel(readiness);

                    return (
                      <View
                        key={`push-${member.id}`}
                        style={[
                          styles.pickerRowCard,
                          readiness === 'ready' && styles.pickerRowCardActive,
                          readiness === 'no_account' && { opacity: 0.65 },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.pickerRowTitle}>
                            {member.name} ({member.relationship})
                          </Text>
                          <Text
                            style={[
                              styles.pickerRowSub,
                              readiness === 'ready' && {
                                color: sosUserColors.success,
                                fontWeight: '600',
                              },
                            ]}
                          >
                            {statusLabel}
                          </Text>
                        </View>
                        <Ionicons
                          name={
                            readiness === 'ready'
                              ? 'checkmark-circle'
                              : readiness === 'no_account'
                                ? 'person-outline'
                                : 'alert-circle-outline'
                          }
                          size={20}
                          color={
                            readiness === 'ready'
                              ? sosUserColors.success
                              : sosUserColors.muted
                          }
                        />
                      </View>
                    );
                  })}

                  {primaryMember && hasValidFamilyDial ? (
                    <Pressable
                      disabled={isDialerBlocked}
                      onPress={() => {
                        setIsFamilySheetVisible(false);
                        void handleCallPrimaryFamily();
                      }}
                      style={[
                        styles.softActionBtn,
                        { marginTop: 6, marginBottom: 8 },
                        isDialerBlocked && { opacity: 0.55 },
                      ]}
                    >
                      <Ionicons
                        name="call-outline"
                        size={16}
                        color={sosUserColors.primary}
                      />
                      <Text style={styles.softActionBtnText}>
                        {isDialerBlocked
                          ? `Dialer Nonaktif (${getSosModeLabel(effectiveSosMode)})`
                          : `Hubungi ${primaryMember.name}`}
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}

              <Pressable
                style={[styles.navyPrimaryBtn, { marginTop: 4 }]}
                onPress={() => setIsFamilySheetVisible(false)}
              >
                <Text style={styles.navyPrimaryBtnText}>Selesai</Text>
              </Pressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* BOTTOM SHEET 4: PILIH RUMAH SAKIT TUJUAN (SIMULASI) */}
      <Modal
        visible={isHospitalSheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsHospitalSheetVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setIsHospitalSheetVisible(false)}
        >
          <Pressable
            style={[
              styles.sheetBox,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                Pilih Rumah Sakit (SIMULASI)
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => setIsHospitalSheetVisible(false)}
              >
                <Ionicons name="close" size={22} color={sosUserColors.primary} />
              </Pressable>
            </View>

            <Text style={[styles.sectionSubtitle, { marginBottom: 10 }]}>
              Seluruh permintaan rumah sakit hanya berupa simulasi di aplikasi
              dan tidak pernah menghubungi rumah sakit sungguhan.
            </Text>

            <TextInput
              style={styles.searchInput}
              placeholder="Cari rumah sakit, klinik, atau kota..."
              placeholderTextColor="#8A9BB0"
              value={hospitalSearch}
              onChangeText={setHospitalSearch}
            />

            <ScrollView showsVerticalScrollIndicator={false}>
              {filteredHospitals.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>
                    Tidak ada fasilitas kesehatan yang cocok.
                  </Text>
                </View>
              ) : (
                filteredHospitals.map((hospital) => {
                  const active = sosSettings.selectedHospitalId === hospital.id;
                  return (
                    <Pressable
                      key={hospital.id}
                      onPress={() => {
                        void triggerSelectionHaptic();
                        void persistSettings({
                          ...sosSettings,
                          selectedHospitalId: hospital.id,
                        });
                        setIsHospitalSheetVisible(false);
                      }}
                      style={[
                        styles.pickerRowCard,
                        active && styles.pickerRowCardActive,
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.pickerRowTitle}>
                          {hospital.name}
                        </Text>
                        <Text style={styles.pickerRowSub} numberOfLines={2}>
                          {hospital.facility_type}
                          {hospital.city ? ` • ${hospital.city}` : ''} •{' '}
                          {HOSPITAL_SIMULATION_PHONE_PLACEHOLDER}
                        </Text>
                      </View>
                      <Ionicons
                        name={active ? 'checkmark-circle' : 'ellipse-outline'}
                        size={20}
                        color={
                          active ? sosUserColors.primary : sosUserColors.muted
                        }
                      />
                    </Pressable>
                  );
                })
              )}

              <Pressable
                style={[styles.softActionBtn, { marginTop: 8 }]}
                onPress={() => {
                  setIsHospitalSheetVisible(false);
                  router.push('/hospital-finder');
                }}
              >
                <Ionicons
                  name="navigate-outline"
                  size={16}
                  color={sosUserColors.primary}
                />
                <Text style={styles.softActionBtnText}>
                  Buka Hospital Finder
                </Text>
              </Pressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* BOTTOM SHEET 5: DAFTAR & PENGELOLAAN RIWAYAT SOS (SOFT DELETE) */}
      <Modal
        visible={isHistorySheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          resetHistorySelectionState();
          setIsHistorySheetVisible(false);
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            resetHistorySelectionState();
            setIsHistorySheetVisible(false);
          }}
        >
          <Pressable
            style={[
              styles.sheetBox,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Riwayat Emergency SOS</Text>
              <View style={styles.sheetHeaderActions}>
                {deletableOwnHistory.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Opsi kelola riwayat SOS"
                    hitSlop={6}
                    onPress={() => {
                      void triggerSelectionHaptic();
                      setIsHistoryMenuOpen((prev) => !prev);
                    }}
                    style={styles.sheetIconBtn}
                  >
                    <Ionicons
                      name="ellipsis-horizontal"
                      size={18}
                      color={sosUserColors.primary}
                    />
                  </Pressable>
                ) : null}

                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    resetHistorySelectionState();
                    setIsHistorySheetVisible(false);
                  }}
                >
                  <Ionicons
                    name="close"
                    size={22}
                    color={sosUserColors.primary}
                  />
                </Pressable>
              </View>
            </View>

            {/* Menu Titik Tiga Minimalis: Pilih Beberapa / Bersihkan Riwayat Selesai */}
            {isHistoryMenuOpen && deletableOwnHistory.length > 0 ? (
              <View style={styles.historyMenuBar}>
                <Pressable
                  onPress={() => {
                    void triggerSelectionHaptic();
                    setIsHistorySelectMode((prev) => !prev);
                    setSelectedHistoryIds([]);
                    setIsHistoryMenuOpen(false);
                  }}
                  style={styles.historyMenuPill}
                >
                  <Ionicons
                    name="checkbox-outline"
                    size={15}
                    color={sosUserColors.primary}
                  />
                  <Text style={styles.historyMenuPillText}>
                    {isHistorySelectMode ? 'Selesai Pilih' : 'Pilih Beberapa'}
                  </Text>
                </Pressable>

                <Pressable
                  disabled={isManagingHistory}
                  onPress={handleClearCompletedHistory}
                  style={[styles.historyMenuPill, styles.historyMenuPillDanger]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={15}
                    color={sosUserColors.dangerDark}
                  />
                  <Text
                    style={[
                      styles.historyMenuPillText,
                      styles.historyMenuPillTextDanger,
                    ]}
                  >
                    Bersihkan Selesai
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <ScrollView showsVerticalScrollIndicator={false}>
              {historyRecords.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Ionicons
                    name="shield-outline"
                    size={26}
                    color={sosUserColors.secondary}
                  />
                  <Text style={styles.emptyText}>
                    Belum ada riwayat kejadian Emergency SOS pada akun ini.
                  </Text>
                </View>
              ) : (
                historyRecords.map((item) => {
                  const pill = getStatusPillColors(item.status);
                  const hospitalLabel =
                    item.selected_hospital_name || item.dispatched_facility;
                  const isOwnCompleted =
                    item.user_id === activeUserId &&
                    (item.status === 'resolved' || item.status === 'cancelled');
                  const isSelected = selectedHistoryIds.includes(item.id);

                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        if (isHistorySelectMode) {
                          if (isOwnCompleted) {
                            void triggerSelectionHaptic();
                            toggleHistorySelection(item.id);
                          }
                          return;
                        }
                        resetHistorySelectionState();
                        setIsHistorySheetVisible(false);
                        setDetailRecord(item);
                      }}
                      style={[
                        styles.historyItemCard,
                        isSelected && styles.historyItemCardSelected,
                        isHistorySelectMode &&
                          !isOwnCompleted && { opacity: 0.52 },
                      ]}
                    >
                      <View style={styles.historyItemRow}>
                        {isHistorySelectMode ? (
                          <Ionicons
                            name={
                              !isOwnCompleted
                                ? 'lock-closed-outline'
                                : isSelected
                                  ? 'checkbox'
                                  : 'square-outline'
                            }
                            size={20}
                            color={
                              isOwnCompleted
                                ? sosUserColors.primary
                                : sosUserColors.muted
                            }
                          />
                        ) : null}

                        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                          <View style={styles.historyTopRow}>
                            <Text style={styles.historyDate}>
                              {formatDateTime(item.created_at)}
                            </Text>
                            <View
                              style={[
                                styles.statusPill,
                                { backgroundColor: pill.bg },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.statusPillText,
                                  { color: pill.text },
                                ]}
                              >
                                {getSOSSimulationStatusLabel(item.status)}
                              </Text>
                            </View>
                          </View>

                          <Text style={styles.historyTitle} numberOfLines={1}>
                            {item.primary_contact_name ||
                              item.family_member_name ||
                              item.caller_name}
                          </Text>

                          <Text style={styles.historyMeta} numberOfLines={1}>
                            {getSosModeLabel(
                              item.sos_mode ??
                                (item.is_test_mode ? 'simulation' : 'active')
                            )}{' '}
                            •{' '}
                            {hospitalLabel
                              ? `RS: ${hospitalLabel}`
                              : 'Tanpa tujuan RS'}
                          </Text>
                        </View>

                        {/* Ikon Hapus Individual (Hanya Riwayat Selesai/Dibatalkan Milik Sendiri) */}
                        {!isHistorySelectMode && isOwnCompleted ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Hapus riwayat SOS ini"
                            hitSlop={6}
                            disabled={isManagingHistory}
                            onPress={(e) => {
                              e.stopPropagation();
                              void triggerLightImpact();
                              handleDeleteSingleHistory(item);
                            }}
                            style={styles.historyTrashBtn}
                          >
                            <Ionicons
                              name="trash-outline"
                              size={15}
                              color={sosUserColors.danger}
                            />
                          </Pressable>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>

            {/* Footer Aksi Multi-Pilih */}
            {isHistorySelectMode ? (
              <View style={styles.historyBulkFooter}>
                <Pressable
                  onPress={resetHistorySelectionState}
                  style={[styles.detailCancelBtn, { backgroundColor: '#F1F5F9' }]}
                >
                  <Text
                    style={[
                      styles.detailCancelBtnText,
                      { color: sosUserColors.muted },
                    ]}
                  >
                    Batal
                  </Text>
                </Pressable>

                <Pressable
                  disabled={
                    selectedHistoryIds.length === 0 || isManagingHistory
                  }
                  onPress={handleDeleteSelectedHistory}
                  style={[
                    styles.detailResolveBtn,
                    { backgroundColor: sosUserColors.danger },
                    (selectedHistoryIds.length === 0 || isManagingHistory) && {
                      opacity: 0.45,
                    },
                  ]}
                >
                  {isManagingHistory ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.detailResolveBtnText}>
                      Hapus ({selectedHistoryIds.length})
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* BOTTOM SHEET 5B: KONFIRMASI PENGHENTIAN SOS (STOP / AKHIRI SOS) */}
      <Modal
        visible={isStopConfirmVisible && ownActiveEvent !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSubmitting) setIsStopConfirmVisible(false);
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            if (!isSubmitting) setIsStopConfirmVisible(false);
          }}
        >
          {ownActiveEvent ? (
            <Pressable
              style={[
                styles.sheetBox,
                { paddingBottom: Math.max(insets.bottom + 18, 24) },
              ]}
              onPress={(e) => e.stopPropagation()}
            >
              <View style={styles.sheetHandle} />
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>Akhiri Emergency SOS</Text>
                <Pressable
                  hitSlop={8}
                  disabled={isSubmitting}
                  onPress={() => setIsStopConfirmVisible(false)}
                >
                  <Ionicons
                    name="close"
                    size={22}
                    color={sosUserColors.primary}
                  />
                </Pressable>
              </View>

              <View style={styles.modalSummaryBox}>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLineLabel}>Waktu Aktivasi</Text>
                  <Text style={styles.summaryLineValue}>
                    {formatDateTime(ownActiveEvent.created_at)}
                  </Text>
                </View>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLineLabel}>
                    Kontak Saat Kejadian
                  </Text>
                  <Text style={styles.summaryLineValue}>
                    {ownActiveEvent.primary_contact_name ||
                      ownActiveEvent.family_member_name ||
                      '-'}
                  </Text>
                </View>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLineLabel}>Mode</Text>
                  <Text style={styles.summaryLineValue}>
                    {getSosModeLabel(
                      ownActiveEvent.sos_mode ??
                        (ownActiveEvent.is_test_mode ? 'simulation' : 'active')
                    )}
                  </Text>
                </View>
              </View>

              <View style={styles.honestNoticeBox}>
                <Ionicons
                  name="information-circle-outline"
                  size={16}
                  color={sosUserColors.warning}
                />
                <Text style={styles.honestNoticeText}>
                  Mengakhiri SOS menutup status aktif di aplikasi dan dashboard
                  admin, namun tidak menyatakan kondisi medis sudah aman secara
                  otomatis.
                  {(ownActiveEvent.sos_mode ??
                    (ownActiveEvent.is_test_mode ? 'simulation' : 'active')) !==
                    'simulation' &&
                  ((ownActiveEvent.notified_family_count ?? 0) > 0 ||
                    (ownActiveEvent.notified_user_ids?.length ?? 0) > 0)
                    ? ' Anggota keluarga yang sebelumnya menerima peringatan akan dikabari bahwa SOS telah diakhiri.'
                    : ''}
                </Text>
              </View>

              <View style={{ gap: 8 }}>
                <Pressable
                  disabled={isSubmitting}
                  onPress={() => {
                    void handleResolveOrCancelSos(ownActiveEvent, 'resolved');
                  }}
                  style={[
                    styles.navyPrimaryBtn,
                    isSubmitting && { opacity: 0.7 },
                  ]}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons
                        name="checkmark-circle-outline"
                        size={18}
                        color="#FFFFFF"
                      />
                      <Text style={styles.navyPrimaryBtnText}>
                        Selesaikan SOS (Resolved)
                      </Text>
                    </>
                  )}
                </Pressable>

                <Pressable
                  disabled={isSubmitting}
                  onPress={() => {
                    void handleResolveOrCancelSos(ownActiveEvent, 'cancelled');
                  }}
                  style={[
                    styles.softActionBtn,
                    { backgroundColor: sosUserColors.dangerSoft },
                    isSubmitting && { opacity: 0.7 },
                  ]}
                >
                  <Ionicons
                    name="close-circle-outline"
                    size={18}
                    color={sosUserColors.dangerDark}
                  />
                  <Text
                    style={[
                      styles.softActionBtnText,
                      { color: sosUserColors.dangerDark },
                    ]}
                  >
                    Batalkan SOS (Cancelled)
                  </Text>
                </Pressable>

                <Pressable
                  disabled={isSubmitting}
                  onPress={() => setIsStopConfirmVisible(false)}
                  style={styles.cancelOutlineBtn}
                >
                  <Text style={styles.cancelOutlineBtnText}>Tetap Aktif</Text>
                </Pressable>
              </View>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>

      {/* BOTTOM SHEET 6: KONFIRMASI AKTIVASI SOS */}
      <Modal
        visible={isConfirmVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSubmitting) setIsConfirmVisible(false);
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            if (!isSubmitting) setIsConfirmVisible(false);
          }}
        >
          <Pressable
            style={[
              styles.sheetBox,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Konfirmasi Aktivasi SOS</Text>
              <Pressable
                hitSlop={8}
                disabled={isSubmitting}
                onPress={() => setIsConfirmVisible(false)}
              >
                <Ionicons name="close" size={22} color={sosUserColors.primary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalSummaryBox}>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLineLabel}>Mode</Text>
                  <Text style={styles.summaryLineValue}>
                    {getSosModeLabel(effectiveSosMode)}
                  </Text>
                </View>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLineLabel}>Target Keluarga</Text>
                  <Text style={styles.summaryLineValue}>
                    {effectiveSosMode === 'simulation'
                      ? 'Tidak mengirim push (Simulasi)'
                      : `${linkedFamilyMembers.length} anggota • ${familyNotificationStatusSummary}`}
                  </Text>
                </View>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLineLabel}>RS (SIMULASI)</Text>
                  <Text style={styles.summaryLineValue}>
                    {selectedHospital
                      ? `${selectedHospital.name} (SIMULASI)`
                      : 'Belum dipilih'}
                  </Text>
                </View>
              </View>

              <View style={styles.settingRowCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickerRowTitle}>
                    Lampirkan Lokasi GPS
                  </Text>
                  <Text style={styles.pickerRowSub}>
                    Menggunakan izin lokasi foreground saat ini
                  </Text>
                </View>
                <Switch
                  value={includeGps}
                  onValueChange={setIncludeGps}
                  trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                  thumbColor={includeGps ? sosUserColors.primary : '#F8FAFC'}
                />
              </View>

              <Text style={styles.fieldLabel}>Kategori Kondisi</Text>
              <View style={styles.chipsWrap}>
                {EMERGENCY_CATEGORIES.map((cat) => {
                  const active = emergencyType === cat.key;
                  return (
                    <Pressable
                      key={cat.key}
                      onPress={() => setEmergencyType(cat.key)}
                      style={[
                        styles.choiceChip,
                        active && styles.choiceChipSelected,
                      ]}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextSelected,
                        ]}
                      >
                        {cat.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.fieldLabel}>Catatan Singkat (Opsional)</Text>
              <TextInput
                style={styles.notesInput}
                placeholder="Contoh: Butuh pendampingan segera di rumah"
                placeholderTextColor="#8A9BB0"
                value={sosNotes}
                onChangeText={setSosNotes}
                multiline
                maxLength={200}
                editable={!isSubmitting}
              />

              <Pressable
                disabled={isSubmitting}
                onPress={() => {
                  void handleConfirmActivateSos();
                }}
                style={[
                  styles.confirmPrimaryBtn,
                  isSubmitting && { opacity: 0.7 },
                ]}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons
                      name="shield-checkmark-outline"
                      size={18}
                      color="#FFFFFF"
                    />
                    <Text style={styles.confirmPrimaryBtnText}>
                      {effectiveSosMode === 'simulation'
                        ? 'Jalankan Simulasi SOS'
                        : effectiveSosMode === 'family_test'
                          ? 'Kirim Uji Notifikasi SOS'
                          : 'Konfirmasi & Aktifkan SOS'}
                    </Text>
                  </>
                )}
              </Pressable>

              <Pressable
                disabled={isSubmitting}
                onPress={() => setIsConfirmVisible(false)}
                style={styles.cancelOutlineBtn}
              >
                <Text style={styles.cancelOutlineBtnText}>Batal</Text>
              </Pressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* BOTTOM SHEET 7: DETAIL KEJADIAN SOS (TERPISAH DARI KONFIGURASI SAAT INI) */}
      <Modal
        visible={detailRecord !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setDetailRecord(null)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setDetailRecord(null)}
        >
          {detailRecord ? (
            <Pressable
              style={[
                styles.sheetBox,
                { paddingBottom: Math.max(insets.bottom + 18, 24) },
              ]}
              onPress={(e) => e.stopPropagation()}
            >
              <View style={styles.sheetHandle} />
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>Detail Kejadian SOS</Text>
                <Pressable hitSlop={8} onPress={() => setDetailRecord(null)}>
                  <Ionicons
                    name="close"
                    size={22}
                    color={sosUserColors.primary}
                  />
                </Pressable>
              </View>

              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.modalSummaryBox}>
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLineLabel}>Waktu Kejadian</Text>
                    <Text style={styles.summaryLineValue}>
                      {formatDateTime(detailRecord.created_at)}
                    </Text>
                  </View>
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLineLabel}>Diaktifkan Oleh</Text>
                    <Text style={styles.summaryLineValue}>
                      {detailRecord.caller_name}
                    </Text>
                  </View>
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLineLabel}>
                      Kontak Saat Kejadian
                    </Text>
                    <Text style={styles.summaryLineValue}>
                      {detailRecord.primary_contact_name ||
                        detailRecord.family_member_name ||
                        '-'}
                    </Text>
                  </View>
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLineLabel}>Lokasi</Text>
                    <Text style={styles.summaryLineValue}>
                      {typeof detailRecord.latitude === 'number' &&
                      typeof detailRecord.longitude === 'number'
                        ? `${detailRecord.latitude.toFixed(5)}, ${detailRecord.longitude.toFixed(5)}`
                        : detailRecord.location_address || 'Tidak dilampirkan'}
                    </Text>
                  </View>
                  {typeof detailRecord.latitude === 'number' &&
                  typeof detailRecord.longitude === 'number' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Buka lokasi kejadian SOS di peta"
                      onPress={() => {
                        const url = `https://www.google.com/maps/search/?api=1&query=${detailRecord.latitude},${detailRecord.longitude}`;
                        void Linking.openURL(url);
                      }}
                      style={[styles.softActionBtn, { marginTop: 4 }]}
                    >
                      <Ionicons
                        name="map-outline"
                        size={15}
                        color={sosUserColors.primary}
                      />
                      <Text style={styles.softActionBtnText}>
                        Lihat Lokasi di Peta
                      </Text>
                    </Pressable>
                  ) : null}
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLineLabel}>
                      RS Tujuan (SIMULASI)
                    </Text>
                    <Text style={styles.summaryLineValue}>
                      {detailRecord.selected_hospital_name ||
                        detailRecord.dispatched_facility ||
                        'Tidak dipilih (SIMULASI)'}
                    </Text>
                  </View>
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLineLabel}>Status</Text>
                    <Text style={styles.summaryLineValue}>
                      {getSOSSimulationStatusLabel(detailRecord.status)} •{' '}
                      {getSosModeLabel(
                        detailRecord.sos_mode ??
                          (detailRecord.is_test_mode ? 'simulation' : 'active')
                      )}
                    </Text>
                  </View>
                  {detailRecord.push_delivery_summary &&
                  typeof detailRecord.push_delivery_summary
                    .target_family_count === 'number' ? (
                    <View style={styles.summaryLine}>
                      <Text style={styles.summaryLineLabel}>
                        Pengiriman Push
                      </Text>
                      <Text style={styles.summaryLineValue}>
                        {detailRecord.push_delivery_summary.sent_device_count ??
                          0}{' '}
                        perangkat terkirim dari{' '}
                        {detailRecord.push_delivery_summary
                          .target_family_count ?? 0}{' '}
                        anggota
                        {typeof detailRecord.push_delivery_summary
                          .receipt_ok_count === 'number'
                          ? ` • ${detailRecord.push_delivery_summary.receipt_ok_count} receipt OK`
                          : ''}
                      </Text>
                    </View>
                  ) : null}
                  {Array.isArray(
                    detailRecord.push_delivery_summary?.failure_reasons
                  ) &&
                  detailRecord.push_delivery_summary!.failure_reasons!.length >
                    0 ? (
                    <Text
                      style={[
                        styles.sectionSubtitle,
                        { color: sosUserColors.warning, marginTop: 2 },
                      ]}
                    >
                      Catatan pengiriman:{' '}
                      {detailRecord.push_delivery_summary!.failure_reasons!.join(
                        ' '
                      )}
                    </Text>
                  ) : null}
                  {Array.isArray(
                    detailRecord.push_delivery_summary?.ticket_ids
                  ) &&
                  detailRecord.push_delivery_summary!.ticket_ids!.length > 0 ? (
                    <Pressable
                      disabled={isCheckingReceipts}
                      onPress={() => {
                        void handleCheckDetailReceipts(detailRecord);
                      }}
                      style={[styles.softActionBtn, { marginTop: 4 }]}
                    >
                      {isCheckingReceipts ? (
                        <ActivityIndicator
                          size="small"
                          color={sosUserColors.primary}
                        />
                      ) : (
                        <>
                          <Ionicons
                            name="receipt-outline"
                            size={15}
                            color={sosUserColors.primary}
                          />
                          <Text style={styles.softActionBtnText}>
                            Periksa Status Receipt Push
                          </Text>
                        </>
                      )}
                    </Pressable>
                  ) : null}
                  {detailRecord.resolved_at ? (
                    <View style={styles.summaryLine}>
                      <Text style={styles.summaryLineLabel}>
                        Waktu Diakhiri
                      </Text>
                      <Text style={styles.summaryLineValue}>
                        {formatDateTime(detailRecord.resolved_at)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {detailRecord.responder_notes ? (
                  <View style={styles.modalSummaryBox}>
                    <Text style={styles.fieldLabel}>Catatan Tinjauan Admin</Text>
                    <Text style={styles.sectionSubtitle}>
                      {detailRecord.responder_notes}
                    </Text>
                  </View>
                ) : null}

                <Text style={styles.fieldLabel}>Respons Keluarga</Text>
                {Array.isArray(detailRecord.family_responses) &&
                detailRecord.family_responses.length > 0 ? (
                  detailRecord.family_responses.map((resp, idx) => (
                    <View
                      key={`${resp.user_id}-${idx}`}
                      style={styles.responseItemBox}
                    >
                      <Text style={styles.responseName}>
                        {resp.responder_name} •{' '}
                        {formatDateTime(resp.responded_at)}
                      </Text>
                      <Text style={styles.responseNote}>{resp.note}</Text>
                    </View>
                  ))
                ) : (
                  <Text style={[styles.sectionSubtitle, { marginBottom: 12 }]}>
                    Belum ada konfirmasi respons dari anggota keluarga.
                  </Text>
                )}

                {detailRecord.status === 'active' ||
                detailRecord.status === 'responding' ? (
                  <View style={{ gap: 8, marginTop: 8 }}>
                    <Pressable
                      style={styles.navyPrimaryBtn}
                      onPress={() => {
                        void handleAcknowledgeSos(detailRecord);
                      }}
                    >
                      <Ionicons
                        name="checkmark-done-outline"
                        size={17}
                        color="#FFFFFF"
                      />
                      <Text style={styles.navyPrimaryBtnText}>
                        Catat Respons Keluarga
                      </Text>
                    </Pressable>

                    {detailRecord.user_id === activeUserId ? (
                      <View style={styles.detailActionsRow}>
                        <Pressable
                          style={styles.detailResolveBtn}
                          onPress={() => {
                            void handleResolveOrCancelSos(
                              detailRecord,
                              'resolved'
                            );
                          }}
                        >
                          <Text style={styles.detailResolveBtnText}>
                            Selesaikan SOS
                          </Text>
                        </Pressable>
                        <Pressable
                          style={styles.detailCancelBtn}
                          onPress={() => {
                            void handleResolveOrCancelSos(
                              detailRecord,
                              'cancelled'
                            );
                          }}
                        >
                          <Text style={styles.detailCancelBtnText}>
                            Batalkan
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </ScrollView>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}
