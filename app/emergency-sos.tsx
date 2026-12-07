import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../components/common/Header';
import { colors } from '../constants/theme';
import {
  DEMO_AMBULANCE_SERVICES,
  DemoAmbulanceService,
} from '../data/sosDemo';
import {
  getPermissionStatusLabel,
  useCurrentLocation,
} from '../hooks/useCurrentLocation';
import { getFamilyMembers } from '../services/familyService';
import {
  createUserSOSSimulation,
  getSOSSimulationStatusLabel,
  getUserSOSSimulations,
  maskContactNumber,
  parseSOSSimulationMeta,
} from '../services/sosService';
import { sosUserColors, styles } from '../styles/userSOS.styles';
import { FamilyMember } from '../types';
import {
  CreateSOSSimulationResult,
  SOSChannel,
  SOSEmergencyType,
  SOSRequest,
  SOSStatus,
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
  triggerWarningHaptic,
} from '../utils/haptics';

const EMERGENCY_CATEGORY_OPTIONS: ReadonlyArray<{
  key: SOSEmergencyType;
  label: string;
}> = [
  { key: 'medis', label: 'Kondisi Medis' },
  { key: 'lansia', label: 'Darurat Lansia' },
  { key: 'anak', label: 'Darurat Anak' },
  { key: 'kecelakaan', label: 'Kecelakaan' },
  { key: 'lainnya', label: 'Lainnya' },
];

function getStatusPillStyle(status: SOSStatus): {
  bg: string;
  border: string;
  text: string;
} {
  switch (status) {
    case 'active':
      return { bg: '#FEE2E2', border: '#FCA5A5', text: '#B91C1C' };
    case 'responding':
      return { bg: '#FEF3C7', border: '#FDE68A', text: '#B45309' };
    case 'resolved':
      return { bg: '#ECFDF5', border: '#A7F3D0', text: '#065F46' };
    case 'cancelled':
      return { bg: '#F3F4F6', border: '#D1D5DB', text: '#4B5563' };
  }
}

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

export default function UserEmergencySOSScreen() {
  const router = useRouter();

  // Library Device Access #1 (Modul): expo-location (foreground only via custom hook Naufal)
  const {
    location,
    permissionStatus,
    isLoading: isLocationLoading,
    errorMessage: locationError,
    fetchCurrentLocation,
  } = useCurrentLocation();

  // State alur konfirmasi SOS & opsi lokasi
  const [isConfirmModalVisible, setIsConfirmModalVisible] = useState(false);
  const [isSosConfirmed, setIsSosConfirmed] = useState(false);
  const [useLocationForDemo, setUseLocationForDemo] = useState(false);

  // State jalur bantuan & pilihan target
  const [selectedChannel, setSelectedChannel] =
    useState<SOSChannel>('family_contact');
  const [selectedFamilyId, setSelectedFamilyId] = useState<string>('');
  const [selectedAmbulanceId, setSelectedAmbulanceId] = useState<string>(
    DEMO_AMBULANCE_SERVICES[0].id
  );
  const [emergencyType, setEmergencyType] = useState<SOSEmergencyType>('medis');
  const [simulationNotes, setSimulationNotes] = useState<string>('');

  // State data anggota keluarga aktual dari CareFam
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [isFamilyLoading, setIsFamilyLoading] = useState<boolean>(true);
  const [familyError, setFamilyError] = useState<string | null>(null);

  // State riwayat simulasi SOS milik User (sinkron dengan status Admin)
  const [historyRecords, setHistoryRecords] = useState<SOSRequest[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // State submit & hasil simulasi
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [simulationResult, setSimulationResult] =
    useState<CreateSOSSimulationResult | null>(null);

  const loadFamilyData = useCallback(async () => {
    setIsFamilyLoading(true);
    setFamilyError(null);
    try {
      const members = await getFamilyMembers();
      setFamilyMembers(members);
      if (members.length > 0) {
        const firstWithContact =
          members.find((m) => Boolean(m.emergencyContact?.trim())) ??
          members[0];
        setSelectedFamilyId((prev) =>
          members.some((m) => m.id === prev) ? prev : firstWithContact.id
        );
      } else {
        setSelectedFamilyId('');
      }
    } catch (err: unknown) {
      setFamilyError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat data anggota keluarga dari CareFam.'
      );
    } finally {
      setIsFamilyLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshing(true);
    else setIsHistoryLoading(true);
    setHistoryError(null);

    try {
      const result = await getUserSOSSimulations();
      setHistoryRecords(result.records);
    } catch (err: unknown) {
      setHistoryError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat riwayat simulasi SOS.'
      );
    } finally {
      setIsHistoryLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadFamilyData();
    void loadHistory();
    return () => {
      cancelSosVibration();
    };
  }, [loadFamilyData, loadHistory]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  // Langkah 3 & 4: Tekan tombol SOS -> picu getaran tegas SOS & tampilkan konfirmasi wajib
  const handlePressSosButton = () => {
    void triggerSosAlertHaptic();
    setSubmitError(null);
    setIsConfirmModalVisible(true);
  };

  const handleConfirmSos = () => {
    void triggerSosConfirmHaptic();
    setIsConfirmModalVisible(false);
    setIsSosConfirmed(true);
  };

  const handleResetSimulationFlow = () => {
    cancelSosVibration();
    void triggerLightImpact();
    setIsSosConfirmed(false);
    setUseLocationForDemo(false);
    setSubmitError(null);
    setSimulationNotes('');
  };

  // Langkah 5: Permintaan lokasi foreground secara sadar (opsional, ada alternatif simulasi tanpa lokasi)
  const handleRequestLocationDemo = async () => {
    void triggerLightImpact();
    setUseLocationForDemo(true);
    await fetchCurrentLocation();
  };

  const handleSkipLocationDemo = () => {
    void triggerSelectionHaptic();
    setUseLocationForDemo(false);
  };

  const membersWithEmergencyContact = familyMembers.filter((m) =>
    Boolean(m.emergencyContact && m.emergencyContact.trim().length > 0)
  );
  const selectedFamilyMember =
    familyMembers.find((m) => m.id === selectedFamilyId) ?? null;
  const selectedAmbulance: DemoAmbulanceService =
    DEMO_AMBULANCE_SERVICES.find((a) => a.id === selectedAmbulanceId) ??
    DEMO_AMBULANCE_SERVICES[0];

  // Langkah 7 & 8: Jalankan simulasi di dalam aplikasi (TANPA telepon/SMS/komunikasi eksternal)
  const handleRunSimulation = async () => {
    setSubmitError(null);

    if (selectedChannel === 'family_contact') {
      if (!selectedFamilyMember) {
        void triggerWarningHaptic();
        setSubmitError(
          'Pilih anggota keluarga yang tersedia terlebih dahulu untuk menjalankan simulasi pemberitahuan.'
        );
        return;
      }
      if (!selectedFamilyMember.emergencyContact?.trim()) {
        void triggerWarningHaptic();
        setSubmitError(
          `Anggota keluarga "${selectedFamilyMember.name}" belum memiliki kontak darurat. Lengkapi data di menu Keluarga Saya terlebih dahulu.`
        );
        return;
      }
    }

    void triggerMediumImpact();
    setIsSubmitting(true);

    try {
      const canAttachLocation =
        useLocationForDemo &&
        permissionStatus === Location.PermissionStatus.GRANTED &&
        location !== null;

      const result = await createUserSOSSimulation({
        channel: selectedChannel,
        targetName:
          selectedChannel === 'family_contact' && selectedFamilyMember
            ? selectedFamilyMember.name
            : selectedAmbulance.name,
        targetRelationOrCode:
          selectedChannel === 'family_contact' && selectedFamilyMember
            ? selectedFamilyMember.relationship
            : selectedAmbulance.demoCode,
        emergencyType,
        userNotes: simulationNotes.trim() || null,
        latitude: canAttachLocation ? location.coords.latitude : null,
        longitude: canAttachLocation ? location.coords.longitude : null,
        locationAccuracy: canAttachLocation ? location.coords.accuracy : null,
        locationUsed: canAttachLocation,
      });

      void triggerSosSuccessHaptic();
      setSimulationResult(result);
      setSimulationNotes('');
      await loadHistory(true);
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Terjadi kesalahan saat mencatat simulasi SOS.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const permissionLabel = getPermissionStatusLabel(permissionStatus);
  const isLocationGranted =
    permissionStatus === Location.PermissionStatus.GRANTED;
  const isLocationDenied =
    permissionStatus === Location.PermissionStatus.DENIED;

  return (
    <View style={styles.container}>
      <Header
        title="Emergency SOS"
        subtitle="Mode Simulasi Bantuan Darurat CareFam"
        backgroundColor={sosUserColors.dangerDark}
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void loadFamilyData();
              void loadHistory(true);
            }}
            colors={[colors.primary]}
          />
        }
      >
        {/* Bar Navigasi & Label Mode Simulasi */}
        <View style={styles.navigationBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali ke Dashboard"
            style={styles.backButton}
            onPress={handleBack}
          >
            <Text style={styles.backButtonText}>← Kembali ke Dashboard</Text>
          </Pressable>

          <View style={styles.simModePill}>
            <Text style={styles.simModePillText}>MODE SIMULASI DEMO</Text>
          </View>
        </View>

        {/* Peringatan Wajib di Bagian Atas */}
        <View style={styles.warningBanner}>
          <Ionicons
            name="warning"
            size={22}
            color={sosUserColors.warningText}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.warningBannerTitle}>
              Peringatan Mode Simulasi Pembelajaran
            </Text>
            <Text style={styles.warningBannerText}>
              Fitur ini hanya untuk simulasi pembelajaran. Tidak menghubungi
              keluarga, ambulans, atau layanan darurat sungguhan.
            </Text>
          </View>
        </View>

        {/* Langkah 1: Tombol SOS Utama dengan Konfirmasi */}
        <View style={styles.sosHeroCard}>
          <Text style={styles.sosHeroTitle}>
            {isSosConfirmed
              ? 'Alur Simulasi SOS Aktif'
              : 'Tombol Simulasi Emergency SOS'}
          </Text>
          <Text style={styles.sosHeroSubtitle}>
            {isSosConfirmed
              ? 'Konfirmasi diterima. Atur opsi lokasi (opsional) lalu pilih jalur Kontak Keluarga atau Cari Ambulans di bawah.'
              : 'Tekan tombol di bawah untuk memulai alur simulasi. Aplikasi akan menampilkan dialog konfirmasi sebelum melanjutkan.'}
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mulai simulasi Emergency SOS"
            style={({ pressed }) => [
              styles.sosBigButton,
              isSosConfirmed && styles.sosBigButtonConfirmed,
              { opacity: pressed ? 0.88 : 1.0 },
            ]}
            onPress={handlePressSosButton}
          >
            <Text style={styles.sosBigButtonText}>
              {isSosConfirmed ? 'AKTIF' : 'SOS'}
            </Text>
            <Text style={styles.sosBigButtonSubtext}>
              {isSosConfirmed ? 'Mode Simulasi' : 'Tekan Simulasi'}
            </Text>
          </Pressable>

          {isSosConfirmed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Atur ulang alur simulasi SOS"
              style={styles.resetSessionButton}
              onPress={handleResetSimulationFlow}
            >
              <Text style={styles.resetSessionButtonText}>
                Atur Ulang Alur Simulasi
              </Text>
            </Pressable>
          ) : null}
        </View>

        {/* Langkah 2 & 3: Muncul setelah User mengonfirmasi tombol SOS */}
        {isSosConfirmed ? (
          <>
            {/* Seksi Penggunaan Lokasi (expo-location foreground) */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>
                  1. Lokasi Perangkat (Opsional — Demo)
                </Text>
                <View
                  style={[
                    styles.locationStatusBadge,
                    isLocationGranted && styles.locationStatusBadgeGranted,
                    isLocationDenied && styles.locationStatusBadgeDenied,
                  ]}
                >
                  <Text style={styles.locationStatusBadgeText}>
                    {permissionLabel}
                  </Text>
                </View>
              </View>

              <Text style={styles.sectionSubtitle}>
                Lokasi hanya diminta untuk mendemonstrasikan pencatatan titik
                koordinat pada mode simulasi pembelajaran. Jika izin ditolak
                atau GPS tidak tersedia, simulasi tetap dapat dilanjutkan tanpa
                lokasi.
              </Text>

              {isLocationLoading ? (
                <View style={styles.stateBox}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.stateText, { marginTop: 8, marginBottom: 0 }]}>
                    Meminta izin foreground & mengambil koordinat simulasi...
                  </Text>
                </View>
              ) : locationError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorBoxText}>{locationError}</Text>
                </View>
              ) : null}

              {!isLocationLoading &&
              useLocationForDemo &&
              isLocationGranted &&
              location !== null ? (
                <View style={styles.coordsBox}>
                  <View style={styles.coordsRow}>
                    <Text style={styles.coordsLabel}>Latitude (Demo)</Text>
                    <Text style={styles.coordsValue}>
                      {location.coords.latitude.toFixed(6)}
                    </Text>
                  </View>
                  <View style={styles.coordsRow}>
                    <Text style={styles.coordsLabel}>Longitude (Demo)</Text>
                    <Text style={styles.coordsValue}>
                      {location.coords.longitude.toFixed(6)}
                    </Text>
                  </View>
                  <View style={styles.coordsRow}>
                    <Text style={styles.coordsLabel}>Akurasi</Text>
                    <Text style={styles.coordsValue}>
                      {location.coords.accuracy !== null
                        ? `±${Math.round(location.coords.accuracy)} meter`
                        : 'Tidak tersedia'}
                    </Text>
                  </View>
                </View>
              ) : !isLocationLoading ? (
                <View style={styles.coordsBox}>
                  <Text style={styles.coordsLabel}>
                    Mode saat ini:{' '}
                    <Text style={{ fontWeight: '700', color: colors.text }}>
                      Alternatif simulasi tanpa lokasi perangkat
                    </Text>
                  </Text>
                </View>
              ) : null}

              <View style={styles.locationButtonRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Izinkan dan ambil lokasi untuk simulasi"
                  style={styles.primarySmallButton}
                  disabled={isLocationLoading}
                  onPress={() => {
                    void handleRequestLocationDemo();
                  }}
                >
                  <Text style={styles.primarySmallButtonText}>
                    {location !== null && useLocationForDemo
                      ? 'Perbarui Lokasi (Demo)'
                      : 'Izinkan & Ambil Lokasi'}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Lanjutkan simulasi tanpa lokasi"
                  style={styles.secondarySmallButton}
                  disabled={isLocationLoading}
                  onPress={handleSkipLocationDemo}
                >
                  <Text style={styles.secondarySmallButtonText}>
                    Simulasi Tanpa Lokasi
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Seksi Pilihan Dua Jalur Bantuan */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>
                  2. Pilih Jalur Bantuan (Simulasi)
                </Text>
                <View style={styles.demoBadge}>
                  <Text style={styles.demoBadgeText}>SIMULASI</Text>
                </View>
              </View>
              <Text style={styles.sectionSubtitle}>
                Pilih salah satu jalur di bawah untuk menjalankan simulasi di
                dalam aplikasi tanpa menghubungi pihak eksternal.
              </Text>

              <View style={styles.channelTabsRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Pilih jalur Kontak Keluarga"
                  style={[
                    styles.channelTabCard,
                    selectedChannel === 'family_contact' &&
                      styles.channelTabCardActive,
                  ]}
                  onPress={() => {
                    if (selectedChannel !== 'family_contact') {
                      void triggerSelectionHaptic();
                    }
                    setSelectedChannel('family_contact');
                    setSubmitError(null);
                  }}
                >
                  <Text style={styles.channelTabIcon}>👨‍👩‍👧</Text>
                  <Text style={styles.channelTabTitle}>Kontak Keluarga</Text>
                  <Text style={styles.channelTabSubtitle}>
                    Data keluarga CareFam
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Pilih jalur Cari Ambulans"
                  style={[
                    styles.channelTabCard,
                    selectedChannel === 'ambulance_demo' &&
                      styles.channelTabCardAmbulanceActive,
                  ]}
                  onPress={() => {
                    if (selectedChannel !== 'ambulance_demo') {
                      void triggerSelectionHaptic();
                    }
                    setSelectedChannel('ambulance_demo');
                    setSubmitError(null);
                  }}
                >
                  <Text style={styles.channelTabIcon}>🚑</Text>
                  <Text style={styles.channelTabTitle}>Cari Ambulans</Text>
                  <Text style={styles.channelTabSubtitle}>
                    Layanan Demo Simulasi
                  </Text>
                </Pressable>
              </View>

              {/* JALUR A: KONTAK KELUARGA */}
              {selectedChannel === 'family_contact' ? (
                <View>
                  <Text style={styles.fieldLabel}>
                    Pilih Anggota Keluarga (Sumber: Data Keluarga CareFam)
                  </Text>

                  {isFamilyLoading ? (
                    <View style={styles.stateBox}>
                      <ActivityIndicator size="small" color={colors.primary} />
                      <Text style={[styles.stateText, { marginTop: 8, marginBottom: 0 }]}>
                        Memuat data anggota keluarga dari CareFam...
                      </Text>
                    </View>
                  ) : familyError ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorBoxText}>{familyError}</Text>
                      <Pressable
                        style={[styles.secondarySmallButton, { marginTop: 8 }]}
                        onPress={() => {
                          void loadFamilyData();
                        }}
                      >
                        <Text style={styles.secondarySmallButtonText}>
                          Muat Ulang Data Keluarga
                        </Text>
                      </Pressable>
                    </View>
                  ) : familyMembers.length === 0 ||
                    membersWithEmergencyContact.length === 0 ? (
                    <View style={styles.stateBox}>
                      <Text style={styles.stateTitle}>
                        Kontak Darurat Keluarga Belum Tersedia
                      </Text>
                      <Text style={styles.stateText}>
                        {familyMembers.length === 0
                          ? 'Belum ada data anggota keluarga yang tersimpan pada akun Anda. Lengkapi data keluarga terlebih dahulu untuk menggunakan jalur Kontak Keluarga.'
                          : 'Anggota keluarga Anda belum memiliki kontak darurat. Silakan lengkapi kontak darurat di halaman Keluarga Saya.'}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Buka halaman Keluarga Saya"
                        style={styles.primarySmallButton}
                        onPress={() => {
                          void triggerLightImpact();
                          router.push('/family');
                        }}
                      >
                        <Text style={styles.primarySmallButtonText}>
                          Lengkapi Data Keluarga →
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    familyMembers.map((member) => {
                      const isSelected = selectedFamilyId === member.id;
                      const hasContact = Boolean(
                        member.emergencyContact?.trim()
                      );

                      return (
                        <Pressable
                          key={member.id}
                          accessibilityRole="button"
                          accessibilityLabel={`Pilih anggota keluarga ${member.name}`}
                          style={[
                            styles.targetCard,
                            isSelected && styles.targetCardSelected,
                            !hasContact && { opacity: 0.65 },
                          ]}
                          onPress={() => {
                            if (selectedFamilyId !== member.id) {
                              void triggerSelectionHaptic();
                            }
                            setSelectedFamilyId(member.id);
                            setSubmitError(null);
                          }}
                        >
                          <View style={styles.targetHeaderRow}>
                            <Text style={styles.targetName}>{member.name}</Text>
                            <View style={styles.targetBadge}>
                              <Text style={styles.targetBadgeText}>
                                {member.relationship}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.targetContactText}>
                            Kontak Darurat:{' '}
                            {hasContact
                              ? maskContactNumber(member.emergencyContact)
                              : 'Belum diisi di profil keluarga'}
                          </Text>
                          <Text style={styles.targetDetailText}>
                            Nomor disamarkan untuk privasi. Simulasi tidak
                            mengirim SMS atau menelepon nomor asli.
                          </Text>
                        </Pressable>
                      );
                    })
                  )}
                </View>
              ) : (
                /* JALUR B: CARI AMBULANS (DATA DEMO TERPISAH) */
                <View>
                  <Text style={styles.fieldLabel}>
                    Pilih Layanan Ambulans Demo (Bukan Layanan Nyata)
                  </Text>

                  {DEMO_AMBULANCE_SERVICES.map((service) => {
                    const isSelected = selectedAmbulanceId === service.id;

                    return (
                      <Pressable
                        key={service.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Pilih ${service.name}`}
                        style={[
                          styles.targetCard,
                          isSelected && styles.targetCardAmbulanceSelected,
                        ]}
                        onPress={() => {
                          if (selectedAmbulanceId !== service.id) {
                            void triggerSelectionHaptic();
                          }
                          setSelectedAmbulanceId(service.id);
                          setSubmitError(null);
                        }}
                      >
                        <View style={styles.targetHeaderRow}>
                          <Text style={styles.targetName}>{service.name}</Text>
                          <View style={styles.demoBadge}>
                            <Text style={styles.demoBadgeText}>
                              {service.label} • {service.demoCode}
                            </Text>
                          </View>
                        </View>
                        <Text
                          style={[
                            styles.targetContactText,
                            { color: sosUserColors.dangerDark },
                          ]}
                        >
                          {service.category}
                        </Text>
                        <Text style={styles.targetDetailText}>
                          {service.description}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {/* Kategori Simulasi & Catatan Singkat */}
              <Text style={styles.fieldLabel}>Kategori Skenario Simulasi</Text>
              <View style={styles.chipsRow}>
                {EMERGENCY_CATEGORY_OPTIONS.map((opt) => {
                  const isSelected = emergencyType === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      accessibilityRole="button"
                      accessibilityLabel={`Pilih kategori ${opt.label}`}
                      style={[styles.chip, isSelected && styles.chipSelected]}
                      onPress={() => {
                        if (emergencyType !== opt.key) {
                          void triggerSelectionHaptic();
                        }
                        setEmergencyType(opt.key);
                      }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          isSelected && styles.chipTextSelected,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.fieldLabel}>
                Catatan Simulasi (Opsional)
              </Text>
              <TextInput
                style={styles.notesInput}
                placeholder="Contoh: Pengujian skenario demo Pekan Demo Modul 5..."
                placeholderTextColor={colors.muted}
                multiline
                value={simulationNotes}
                onChangeText={setSimulationNotes}
                editable={!isSubmitting}
              />

              {submitError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorBoxText}>{submitError}</Text>
                </View>
              ) : null}

              {/* Tombol Eksekusi Simulasi */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  selectedChannel === 'family_contact'
                    ? 'Simulasikan Pemberitahuan ke Kontak Keluarga'
                    : 'Simulasikan Panggilan Ambulans Demo'
                }
                style={[
                  styles.simulateSubmitButton,
                  selectedChannel === 'ambulance_demo' &&
                    styles.simulateSubmitAmbulance,
                  (isSubmitting ||
                    (selectedChannel === 'family_contact' &&
                      membersWithEmergencyContact.length === 0)) &&
                    styles.simulateSubmitDisabled,
                ]}
                disabled={
                  isSubmitting ||
                  (selectedChannel === 'family_contact' &&
                    membersWithEmergencyContact.length === 0)
                }
                onPress={() => {
                  void handleRunSimulation();
                }}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons
                      name={
                        selectedChannel === 'family_contact'
                          ? 'notifications-outline'
                          : 'medkit-outline'
                      }
                      size={18}
                      color="#FFFFFF"
                    />
                    <Text style={styles.simulateSubmitText}>
                      {selectedChannel === 'family_contact'
                        ? 'Simulasikan Pemberitahuan'
                        : 'Simulasikan Panggilan'}
                    </Text>
                  </>
                )}
              </Pressable>
            </View>
          </>
        ) : null}

        {/* Seksi Riwayat Permintaan Simulasi User (Sinkron Status Admin) */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Riwayat Simulasi SOS Saya</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Muat ulang riwayat simulasi SOS"
              onPress={() => {
                void triggerLightImpact();
                void loadHistory(true);
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '700',
                  color: colors.primary,
                }}
              >
                Muat Ulang
              </Text>
            </Pressable>
          </View>
          <Text style={styles.sectionSubtitle}>
            Menampilkan catatan simulasi milik akun Anda dan pembaruan status
            dari Admin SOS Monitoring.
          </Text>

          {isHistoryLoading && !isRefreshing ? (
            <View style={styles.stateBox}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[styles.stateText, { marginTop: 8, marginBottom: 0 }]}>
                Memuat riwayat simulasi dari Supabase...
              </Text>
            </View>
          ) : historyError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorBoxText}>{historyError}</Text>
            </View>
          ) : historyRecords.length === 0 ? (
            <View style={styles.stateBox}>
              <Text style={styles.stateTitle}>Belum Ada Riwayat Simulasi</Text>
              <Text style={[styles.stateText, { marginBottom: 0 }]}>
                Permintaan simulasi yang Anda jalankan melalui tombol SOS di
                atas akan tampil di sini.
              </Text>
            </View>
          ) : (
            historyRecords.map((item) => {
              const meta = parseSOSSimulationMeta(item);
              const pillStyle = getStatusPillStyle(item.status);

              return (
                <View key={item.id} style={styles.historyCard}>
                  <View style={styles.historyBadgeRow}>
                    <View style={styles.demoBadge}>
                      <Text style={styles.demoBadgeText}>SIMULASI</Text>
                    </View>
                    <View style={styles.targetBadge}>
                      <Text style={styles.targetBadgeText}>
                        {meta.channelLabel}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.statusPill,
                        {
                          backgroundColor: pillStyle.bg,
                          borderColor: pillStyle.border,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.statusPillText, { color: pillStyle.text }]}
                      >
                        {getSOSSimulationStatusLabel(item.status)}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.historyTargetText}>
                    Target: {item.family_member_name || 'Simulasi SOS'}
                  </Text>
                  <Text style={styles.historyMetaText}>
                    Waktu: {formatDateTime(item.created_at)}
                  </Text>
                  {item.latitude !== null && item.longitude !== null ? (
                    <Text style={styles.historyMetaText}>
                      Koordinat Demo: {Number(item.latitude).toFixed(5)},{' '}
                      {Number(item.longitude).toFixed(5)}
                    </Text>
                  ) : (
                    <Text style={styles.historyMetaText}>
                      Lokasi: Tidak disertakan (alternatif simulasi)
                    </Text>
                  )}
                  <Text style={[styles.historyNotesText, { marginTop: 4 }]}>
                    {meta.cleanNotes}
                  </Text>

                  {item.responder_notes ? (
                    <View style={styles.adminNoteBox}>
                      <Text style={styles.adminNoteLabel}>
                        CATATAN TINJAUAN ADMIN
                      </Text>
                      <Text style={styles.adminNoteText}>
                        {item.responder_notes}
                      </Text>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* Modal 1: Konfirmasi Wajib Sebelum Memulai Alur Simulasi */}
      <Modal
        visible={isConfirmModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsConfirmModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Ionicons
                name="shield-checkmark"
                size={22}
                color={sosUserColors.danger}
              />
              <View style={styles.demoBadge}>
                <Text style={styles.demoBadgeText}>KONFIRMASI SIMULASI</Text>
              </View>
            </View>
            <Text style={styles.modalTitle}>
              Lanjutkan Alur Simulasi SOS?
            </Text>
            <Text style={styles.modalBody}>
              Anda akan membuka pilihan jalur bantuan (Kontak Keluarga atau Cari
              Ambulans) dalam mode simulasi pembelajaran. Tidak ada panggilan
              telepon, SMS, atau permintaan bantuan darurat sungguhan yang akan
              dikirim.
            </Text>

            <View style={styles.modalButtonRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Batalkan simulasi SOS"
                style={styles.secondarySmallButton}
                onPress={() => {
                  cancelSosVibration();
                  void triggerLightImpact();
                  setIsConfirmModalVisible(false);
                }}
              >
                <Text style={styles.secondarySmallButtonText}>Batal</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ya, lanjutkan simulasi SOS"
                style={[
                  styles.primarySmallButton,
                  { backgroundColor: sosUserColors.danger },
                ]}
                onPress={handleConfirmSos}
              >
                <Text style={styles.primarySmallButtonText}>
                  Ya, Lanjutkan Simulasi
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal 2: Hasil Simulasi (Jujur & Tidak Mengklaim Bantuan Nyata) */}
      <Modal
        visible={simulationResult !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSimulationResult(null)}
      >
        <View style={styles.modalBackdrop}>
          {simulationResult ? (() => {
            const meta = parseSOSSimulationMeta(simulationResult.record);
            return (
              <View style={styles.modalCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <Ionicons
                    name="checkmark-circle"
                    size={24}
                    color={sosUserColors.successText}
                  />
                  <View style={styles.demoBadge}>
                    <Text style={styles.demoBadgeText}>HASIL SIMULASI</Text>
                  </View>
                </View>

                <Text style={styles.modalTitle}>
                  {meta.channel === 'family_contact'
                    ? 'Simulasi Pemberitahuan Selesai'
                    : 'Simulasi Panggilan Selesai'}
                </Text>

                <Text style={styles.modalBody}>
                  {simulationResult.storageMessage}
                </Text>

                <View style={styles.modalSummaryBox}>
                  <View style={styles.modalSummaryRow}>
                    <Text style={styles.modalSummaryLabel}>Jalur Dipilih</Text>
                    <Text style={styles.modalSummaryValue}>
                      {meta.channelLabel}
                    </Text>
                  </View>
                  <View style={styles.modalSummaryRow}>
                    <Text style={styles.modalSummaryLabel}>Target Simulasi</Text>
                    <Text style={styles.modalSummaryValue}>
                      {simulationResult.record.family_member_name || '-'}
                    </Text>
                  </View>
                  <View style={styles.modalSummaryRow}>
                    <Text style={styles.modalSummaryLabel}>Status Tercatat</Text>
                    <Text style={styles.modalSummaryValue}>
                      {getSOSSimulationStatusLabel(
                        simulationResult.record.status
                      )}
                    </Text>
                  </View>
                  <View style={styles.modalSummaryRow}>
                    <Text style={styles.modalSummaryLabel}>Lokasi Demo</Text>
                    <Text style={styles.modalSummaryValue}>
                      {simulationResult.record.latitude !== null &&
                      simulationResult.record.longitude !== null
                        ? `${Number(simulationResult.record.latitude).toFixed(5)}, ${Number(simulationResult.record.longitude).toFixed(5)}`
                        : 'Tidak disertakan'}
                    </Text>
                  </View>
                </View>

                <View style={styles.modalDisclaimerBox}>
                  <Text style={styles.modalDisclaimerText}>
                    Pemberitahuan Penting: Ini adalah hasil simulasi di dalam
                    aplikasi. Tidak ada panggilan yang tersambung, tidak ada
                    pesan yang dikirim ke keluarga, dan tidak ada ambulans atau
                    bantuan sungguhan yang dikirim.
                  </Text>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Tutup hasil simulasi"
                  style={styles.primarySmallButton}
                  onPress={() => {
                    void triggerLightImpact();
                    setSimulationResult(null);
                  }}
                >
                  <Text style={styles.primarySmallButtonText}>
                    Tutup Layar Simulasi
                  </Text>
                </Pressable>
              </View>
            );
          })() : null}
        </View>
      </Modal>
    </View>
  );
}
