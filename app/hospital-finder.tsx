import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Modal,
  Platform,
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
  getPermissionStatusLabel,
  useCurrentLocation,
} from '../hooks/useCurrentLocation';
import {
  buildHospitalDirectionsUrl,
  getUserActiveHospitals,
} from '../services/hospitalService';
import { finderColors, styles } from '../styles/userHospitalFinder.styles';
import { FacilityType, Hospital } from '../types/admin';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSelectionHaptic,
} from '../utils/haptics';

const FACILITY_TYPE_FILTERS: ReadonlyArray<'all' | FacilityType> = [
  'all',
  'Rumah Sakit',
  'Klinik',
  'Puskesmas',
  'Laboratorium',
  'Apotek',
];

function getFacilityBadgeStyle(type: FacilityType): {
  bg: string;
  border: string;
  text: string;
} {
  switch (type) {
    case 'Rumah Sakit':
      return { bg: '#FEF2F2', border: '#FECACA', text: '#DC2626' };
    case 'Klinik':
      return { bg: '#EFF6FF', border: '#BFDBFE', text: '#2563EB' };
    case 'Puskesmas':
      return { bg: '#ECFDF5', border: '#A7F3D0', text: '#059669' };
    case 'Laboratorium':
      return { bg: '#FAF5FF', border: '#E9D5FF', text: '#7C3AED' };
    case 'Apotek':
      return { bg: '#FFFBEB', border: '#FDE68A', text: '#D97706' };
  }
}

function formatUpdatedDate(dateStr?: string | null): string {
  if (!dateStr) return '-';
  try {
    return new Date(dateStr).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export default function HospitalFinderScreen() {
  const router = useRouter();

  // Library Device Access: expo-location (foreground only via hook Naufal)
  const {
    location,
    permissionStatus,
    isLoading: isLocationLoading,
    errorMessage: locationError,
    fetchCurrentLocation,
  } = useCurrentLocation();

  // State wilayah hasil reverse geocoding (opsional, dari lokasi aktual perangkat)
  const [detectedArea, setDetectedArea] = useState<string | null>(null);
  const [isGeocoding, setIsGeocoding] = useState<boolean>(false);

  // State pencarian, filter, dan pagination
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [appliedSearch, setAppliedSearch] = useState<string>('');
  const [selectedType, setSelectedType] = useState<'all' | FacilityType>('all');
  const [page, setPage] = useState<number>(1);
  const pageSize = 10;

  // State data fasilitas kesehatan dari Supabase (public.hospitals)
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [isTableMissing, setIsTableMissing] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // State Modal Detail Fasilitas
  const [selectedHospital, setSelectedHospital] = useState<Hospital | null>(
    null
  );

  // Memuat daftar fasilitas kesehatan aktif dari Supabase
  const loadHospitals = useCallback(
    async (
      targetPage: number = 1,
      searchOverride?: string,
      isRefresh: boolean = false
    ) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setErrorMessage(null);

      try {
        const result = await getUserActiveHospitals({
          search: searchOverride !== undefined ? searchOverride : appliedSearch,
          typeFilter: selectedType,
          page: targetPage,
          pageSize,
        });

        setHospitals(result.hospitals);
        setTotalCount(result.totalCount);
        setTotalPages(result.totalPages);
        setPage(result.page);
        setIsTableMissing(Boolean(result.isSupabaseTableMissing));
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memuat daftar fasilitas kesehatan. Periksa koneksi internet Anda.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [appliedSearch, selectedType]
  );

  useEffect(() => {
    void loadHospitals(1);
  }, [loadHospitals]);

  // Reverse geocoding hanya ketika koordinat valid berhasil didapatkan
  useEffect(() => {
    let isMounted = true;

    async function detectCityFromLocation() {
      if (!location) {
        setDetectedArea(null);
        return;
      }

      setIsGeocoding(true);
      try {
        const addresses = await Location.reverseGeocodeAsync({
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        });

        if (!isMounted) return;

        const first = addresses[0];
        const area =
          first?.city ||
          first?.subregion ||
          first?.district ||
          first?.region ||
          null;
        setDetectedArea(area);
      } catch {
        if (isMounted) {
          setDetectedArea(null);
        }
      } finally {
        if (isMounted) {
          setIsGeocoding(false);
        }
      }
    }

    void detectCityFromLocation();

    return () => {
      isMounted = false;
    };
  }, [location]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  const handleUseMyLocation = async () => {
    void triggerLightImpact();
    await fetchCurrentLocation();
  };

  const handleSearchSubmit = () => {
    const clean = searchQuery.trim();
    setAppliedSearch(clean);
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setAppliedSearch('');
  };

  const handleSearchDetectedArea = () => {
    if (!detectedArea) return;
    void triggerSelectionHaptic();
    setSearchQuery(detectedArea);
    setAppliedSearch(detectedArea);
  };

  const handleOpenDirections = async (hospital: Hospital) => {
    const originCoords =
      permissionStatus === Location.PermissionStatus.GRANTED && location
        ? {
            latitude: location.coords.latitude,
            longitude: location.coords.longitude,
          }
        : null;

    const directionsUrl = buildHospitalDirectionsUrl(hospital, originCoords);
    if (!directionsUrl) {
      void triggerErrorHaptic();
      const msg =
        'Alamat tujuan fasilitas kesehatan ini belum lengkap sehingga petunjuk arah tidak dapat dibuka.';
      if (Platform.OS === 'web') {
        window.alert(msg);
      } else {
        Alert.alert('Petunjuk Arah Tidak Tersedia', msg);
      }
      return;
    }

    void triggerLightImpact();
    try {
      const canOpen = await Linking.canOpenURL(directionsUrl);
      if (!canOpen && Platform.OS !== 'web') {
        Alert.alert(
          'Tidak Dapat Membuka Peta',
          'Perangkat tidak menemukan aplikasi peta/browser untuk membuka tautan petunjuk arah.'
        );
        return;
      }
      await Linking.openURL(directionsUrl);
    } catch {
      void triggerErrorHaptic();
      const errMsg =
        'Gagal membuka aplikasi peta untuk menampilkan petunjuk arah.';
      if (Platform.OS === 'web') {
        window.alert(errMsg);
      } else {
        Alert.alert('Gagal Membuka Peta', errMsg);
      }
    }
  };

  const permissionLabel = getPermissionStatusLabel(permissionStatus);
  const isLocationGranted =
    permissionStatus === Location.PermissionStatus.GRANTED;
  const isLocationDenied =
    permissionStatus === Location.PermissionStatus.DENIED;

  const renderListHeader = () => (
    <View>
      {/* Navigasi Kembali & Total Fasilitas */}
      <View style={styles.navigationBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kembali ke Dashboard"
          style={styles.backButton}
          onPress={handleBack}
        >
          <Text style={styles.backButtonText}>← Kembali ke Dashboard</Text>
        </Pressable>

        <View style={styles.countBadge}>
          <Text style={styles.countBadgeText}>
            {totalCount} Fasilitas Aktif
          </Text>
        </View>
      </View>

      {/* Kartu Lokasi User (Gunakan Lokasi Saya — Foreground Only) */}
      <View style={styles.locationCard}>
        <View style={styles.locationHeaderRow}>
          <View style={styles.locationTitleRow}>
            <Ionicons name="navigate" size={18} color={colors.primary} />
            <Text style={styles.locationTitle}>Lokasi Anda</Text>
          </View>
          <View
            style={[
              styles.permissionBadge,
              isLocationGranted && styles.permissionBadgeGranted,
              isLocationDenied && styles.permissionBadgeDenied,
            ]}
          >
            <Text style={styles.permissionBadgeText}>{permissionLabel}</Text>
          </View>
        </View>

        <Text style={styles.locationReasonText}>
          Lokasi perangkat digunakan hanya saat aplikasi aktif untuk mendeteksi
          wilayah/kota Anda dan menjadi titik awal saat membuka petunjuk arah ke
          fasilitas kesehatan.
        </Text>

        {isLocationLoading ? (
          <View
            style={[
              styles.coordsSummaryBox,
              { flexDirection: 'row', alignItems: 'center', gap: 8 },
            ]}
          >
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.coordsLabel}>
              Meminta izin foreground & mengambil koordinat perangkat...
            </Text>
          </View>
        ) : locationError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{locationError}</Text>
            <Text
              style={[
                styles.errorBannerText,
                { marginTop: 4, fontWeight: '600' },
              ]}
            >
              Anda tetap dapat mencari fasilitas kesehatan secara manual
              berdasarkan nama, alamat, atau kota di bawah ini.
            </Text>
          </View>
        ) : location ? (
          <View style={styles.coordsSummaryBox}>
            <View style={styles.coordsRow}>
              <Text style={styles.coordsLabel}>Koordinat Perangkat</Text>
              <Text style={styles.coordsValue}>
                {location.coords.latitude.toFixed(5)},{' '}
                {location.coords.longitude.toFixed(5)}
              </Text>
            </View>
            <View style={styles.coordsRow}>
              <Text style={styles.coordsLabel}>Akurasi GPS</Text>
              <Text style={styles.coordsValue}>
                {location.coords.accuracy !== null
                  ? `±${Math.round(location.coords.accuracy)} meter`
                  : 'Tidak tersedia'}
              </Text>
            </View>
            <View style={styles.coordsRow}>
              <Text style={styles.coordsLabel}>Wilayah Terdeteksi</Text>
              <Text style={styles.coordsValue}>
                {isGeocoding
                  ? 'Mendeteksi wilayah...'
                  : detectedArea || 'Koordinat tersedia (kota tidak terdeteksi)'}
              </Text>
            </View>
            <Text style={styles.limitationNote}>
              Catatan: Jarak pasti (km) tidak dihitung karena tabel fasilitas
              kesehatan CareFam belum menyimpan kolom koordinat per fasilitas.
              Koordinat Anda dipakai sebagai titik awal pada tombol Petunjuk
              Arah.
            </Text>
          </View>
        ) : null}

        <View style={styles.locationActionRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Gunakan Lokasi Saya"
            style={styles.locationPrimaryButton}
            disabled={isLocationLoading}
            onPress={() => {
              void handleUseMyLocation();
            }}
          >
            <Ionicons name="locate" size={16} color="#FFFFFF" />
            <Text style={styles.locationPrimaryButtonText}>
              {location ? 'Perbarui Lokasi Saya' : 'Gunakan Lokasi Saya'}
            </Text>
          </Pressable>

          {detectedArea ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Cari fasilitas di wilayah ${detectedArea}`}
              style={styles.locationSecondaryButton}
              onPress={handleSearchDetectedArea}
            >
              <Ionicons name="search" size={15} color="#0F766E" />
              <Text style={styles.locationSecondaryButtonText} numberOfLines={1}>
                Cari di {detectedArea}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Kartu Pencarian & Filter Jenis Fasilitas */}
      <View style={styles.searchCard}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.muted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari nama rumah sakit, klinik, alamat, atau kota..."
            placeholderTextColor={colors.muted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="search"
          />
          {searchQuery.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hapus pencarian"
              onPress={handleClearSearch}
              style={{ padding: 4 }}
            >
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {FACILITY_TYPE_FILTERS.map((typeOption) => {
            const isSelected = selectedType === typeOption;
            const label = typeOption === 'all' ? 'Semua Jenis' : typeOption;

            return (
              <Pressable
                key={typeOption}
                accessibilityRole="button"
                accessibilityLabel={`Filter jenis ${label}`}
                style={[
                  styles.filterChip,
                  isSelected && styles.filterChipActive,
                ]}
                onPress={() => {
                  if (selectedType !== typeOption) {
                    void triggerSelectionHaptic();
                  }
                  setSelectedType(typeOption);
                }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    isSelected && styles.filterChipTextActive,
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Informasi Jujur Terkait Peta Interaktif & Sumber Data */}
      <View style={styles.mapInfoBanner}>
        <Ionicons
          name="map-outline"
          size={17}
          color={finderColors.amberText}
        />
        <Text style={styles.mapInfoText}>
          Data bersumber dari direktori Supabase CareFam (
          <Text style={{ fontWeight: '700' }}>public.hospitals</Text>). Peta
          marker dalam aplikasi belum diaktifkan karena tabel faskes belum
          memiliki kolom koordinat dan library peta native belum dipasang.
          Gunakan tombol <Text style={{ fontWeight: '700' }}>Petunjuk Arah</Text>{' '}
          untuk membuka navigasi pada aplikasi peta perangkat Anda.
        </Text>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <Header
        title="Hospital Finder"
        subtitle="Cari rumah sakit, klinik, dan puskesmas dari direktori CareFam"
        backgroundColor={colors.primary}
      />

      <View style={styles.contentWrapper}>
        {isLoading && !isRefreshing ? (
          <ScrollView contentContainerStyle={styles.listContent}>
            {renderListHeader()}
            <View style={styles.stateCard}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.stateTitle}>Memuat Fasilitas Kesehatan</Text>
              <Text style={[styles.stateSubtitle, { marginBottom: 0 }]}>
                Mengambil daftar fasilitas kesehatan aktif dari Supabase...
              </Text>
            </View>
          </ScrollView>
        ) : errorMessage ? (
          <ScrollView contentContainerStyle={styles.listContent}>
            {renderListHeader()}
            <View style={styles.stateCard}>
              <Ionicons
                name="alert-circle-outline"
                size={40}
                color={finderColors.errorText}
              />
              <Text style={styles.stateTitle}>
                Gagal Memuat Data Fasilitas
              </Text>
              <Text style={styles.stateSubtitle}>{errorMessage}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Coba muat ulang fasilitas kesehatan"
                style={styles.retryButton}
                onPress={() => {
                  void loadHospitals(1);
                }}
              >
                <Text style={styles.retryButtonText}>Coba Lagi</Text>
              </Pressable>
            </View>
          </ScrollView>
        ) : (
          <FlatList
            data={hospitals}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={renderListHeader()}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={() => {
                  void loadHospitals(1, undefined, true);
                }}
                colors={[colors.primary]}
                tintColor={colors.primary}
              />
            }
            ListEmptyComponent={
              <View style={styles.stateCard}>
                <Ionicons
                  name="business-outline"
                  size={40}
                  color={colors.muted}
                />
                <Text style={styles.stateTitle}>
                  {isTableMissing
                    ? 'Tabel Fasilitas Kesehatan Belum Tersedia'
                    : 'Fasilitas Kesehatan Tidak Ditemukan'}
                </Text>
                <Text style={styles.stateSubtitle}>
                  {isTableMissing
                    ? 'Tabel public.hospitals belum dibuat di database Supabase. Jalankan migrasi supabase/sql/02_hospital_management.sql agar data fasilitas tampil di sini.'
                    : appliedSearch || selectedType !== 'all'
                      ? 'Tidak ada fasilitas kesehatan aktif yang cocok dengan kata kunci atau filter jenis yang dipilih.'
                      : 'Belum ada data fasilitas kesehatan aktif yang ditambahkan oleh Admin pada modul Hospital Management.'}
                </Text>
                {appliedSearch || selectedType !== 'all' ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Reset pencarian dan filter fasilitas"
                    style={styles.retryButton}
                    onPress={() => {
                      setSearchQuery('');
                      setAppliedSearch('');
                      setSelectedType('all');
                    }}
                  >
                    <Text style={styles.retryButtonText}>
                      Tampilkan Semua Fasilitas
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            }
            renderItem={({ item }) => {
              const badge = getFacilityBadgeStyle(item.facility_type);
              const hasValidAddress = Boolean(item.address?.trim());

              return (
                <View style={styles.facilityCard}>
                  <View style={styles.facilityHeaderRow}>
                    <View
                      style={[
                        styles.typeBadge,
                        {
                          backgroundColor: badge.bg,
                          borderColor: badge.border,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.typeBadgeText, { color: badge.text }]}
                      >
                        {item.facility_type}
                      </Text>
                    </View>

                    {item.city ? (
                      <View style={styles.cityPill}>
                        <Ionicons
                          name="location-outline"
                          size={12}
                          color={colors.muted}
                        />
                        <Text style={styles.cityPillText}>{item.city}</Text>
                      </View>
                    ) : null}
                  </View>

                  <Text style={styles.facilityName}>{item.name}</Text>

                  <View style={styles.infoRow}>
                    <Ionicons
                      name="map-outline"
                      size={15}
                      color={colors.muted}
                    />
                    <Text style={styles.infoRowText}>{item.address}</Text>
                  </View>

                  <View style={styles.infoRow}>
                    <Ionicons
                      name="call-outline"
                      size={15}
                      color={colors.muted}
                    />
                    <Text style={styles.infoRowText}>
                      {item.phone?.trim()
                        ? item.phone
                        : 'Nomor kontak belum tersedia di direktori'}
                    </Text>
                  </View>

                  <View style={styles.cardActionsRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Lihat detail ${item.name}`}
                      style={styles.detailButton}
                      onPress={() => {
                        void triggerLightImpact();
                        setSelectedHospital(item);
                      }}
                    >
                      <Ionicons
                        name="information-circle-outline"
                        size={16}
                        color="#1D4ED8"
                      />
                      <Text style={styles.detailButtonText}>Lihat Detail</Text>
                    </Pressable>

                    {hasValidAddress ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Petunjuk arah ke ${item.name}`}
                        style={styles.directionsButton}
                        onPress={() => {
                          void handleOpenDirections(item);
                        }}
                      >
                        <Ionicons
                          name="navigate-outline"
                          size={16}
                          color="#FFFFFF"
                        />
                        <Text style={styles.directionsButtonText}>
                          Petunjuk Arah
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            }}
            ListFooterComponent={
              totalPages > 1 ? (
                <View style={styles.paginationRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Halaman sebelumnya"
                    style={[
                      styles.paginationButton,
                      page <= 1 && styles.paginationButtonDisabled,
                    ]}
                    disabled={page <= 1}
                    onPress={() => {
                      if (page > 1) void loadHospitals(page - 1);
                    }}
                  >
                    <Ionicons
                      name="chevron-back"
                      size={16}
                      color={colors.text}
                    />
                  </Pressable>

                  <Text style={styles.paginationText}>
                    {page} / {totalPages}
                  </Text>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Halaman berikutnya"
                    style={[
                      styles.paginationButton,
                      page >= totalPages && styles.paginationButtonDisabled,
                    ]}
                    disabled={page >= totalPages}
                    onPress={() => {
                      if (page < totalPages) void loadHospitals(page + 1);
                    }}
                  >
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={colors.text}
                    />
                  </Pressable>
                </View>
              ) : undefined
            }
          />
        )}
      </View>

      {/* Modal Detail Fasilitas Kesehatan */}
      <Modal
        visible={selectedHospital !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedHospital(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalHeaderTitle}>
                Detail Fasilitas Kesehatan
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tutup detail fasilitas kesehatan"
                style={styles.modalCloseButton}
                onPress={() => setSelectedHospital(null)}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </Pressable>
            </View>

            {selectedHospital ? (
              <ScrollView style={styles.modalScroll}>
                <View style={styles.detailInfoBox}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Nama Fasilitas</Text>
                    <Text style={styles.detailValue}>
                      {selectedHospital.name}
                    </Text>
                  </View>

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Jenis Fasilitas</Text>
                    <Text style={styles.detailValue}>
                      {selectedHospital.facility_type}
                    </Text>
                  </View>

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Alamat</Text>
                    <Text style={styles.detailValue}>
                      {selectedHospital.address}
                    </Text>
                  </View>

                  {selectedHospital.city ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Kota / Wilayah</Text>
                      <Text style={styles.detailValue}>
                        {selectedHospital.city}
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Kontak Telepon</Text>
                    <Text style={styles.detailValue}>
                      {selectedHospital.phone?.trim()
                        ? selectedHospital.phone
                        : 'Belum tersedia pada direktori'}
                    </Text>
                  </View>

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Status Direktori</Text>
                    <Text style={styles.detailValue}>
                      Aktif di Direktori CareFam (Diperbarui:{' '}
                      {formatUpdatedDate(selectedHospital.updated_at)})
                    </Text>
                  </View>
                </View>

                {/* Keterbatasan Data Jujur */}
                <View style={styles.disclaimerCard}>
                  <Text style={styles.disclaimerTitle}>
                    Informasi Sumber &amp; Keterbatasan Data
                  </Text>
                  <Text style={styles.disclaimerText}>
                    Data ini bersumber dari tabel Supabase public.hospitals yang
                    dikelola Admin CareFam dan tidak diperbarui secara
                    real-time. Informasi jam operasional, status buka/tutup,
                    ketersediaan ambulans, dan koordinat presisi belum tersedia
                    pada skema database saat ini. Konfirmasi langsung ke
                    fasilitas terkait sebelum berkunjung.
                  </Text>
                </View>

                {selectedHospital.address?.trim() ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Buka petunjuk arah ke ${selectedHospital.name}`}
                    style={styles.modalPrimaryButton}
                    onPress={() => {
                      void handleOpenDirections(selectedHospital);
                    }}
                  >
                    <Ionicons
                      name="navigate-outline"
                      size={18}
                      color="#FFFFFF"
                    />
                    <Text style={styles.modalPrimaryButtonText}>
                      Buka Petunjuk Arah di Peta
                    </Text>
                  </Pressable>
                ) : null}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}
