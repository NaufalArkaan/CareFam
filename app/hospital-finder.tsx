import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getPermissionStatusLabel,
  useCurrentLocation,
} from '../hooks/useCurrentLocation';
import {
  formatStraightLineDistance,
  getUserActiveHospitals,
  sortHospitalsByDistance,
} from '../services/hospitalService';
import { finderColors, styles } from '../styles/userHospitalFinder.styles';
import type {
  FacilityType,
  Hospital,
  HospitalWithDistance,
} from '../types/admin';
import {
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

function getFacilityVisual(type: FacilityType): {
  bg: string;
  text: string;
  icon: keyof typeof Ionicons.glyphMap;
} {
  switch (type) {
    case 'Rumah Sakit':
      return { bg: '#FEF2F2', text: '#DC2626', icon: 'medkit-outline' };
    case 'Klinik':
      return { bg: '#E8F2FD', text: '#2563EB', icon: 'pulse-outline' };
    case 'Puskesmas':
      return { bg: '#EAF7EE', text: '#15803D', icon: 'fitness-outline' };
    case 'Laboratorium':
      return { bg: '#F3EEFD', text: '#7C3AED', icon: 'flask-outline' };
    case 'Apotek':
      return { bg: '#FFF4E5', text: '#D97706', icon: 'bandage-outline' };
  }
}

export default function HospitalFinderScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const {
    location,
    permissionStatus,
    isLoading: isLocationLoading,
    errorMessage: locationError,
    fetchCurrentLocation,
  } = useCurrentLocation();

  const [detectedArea, setDetectedArea] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [appliedSearch, setAppliedSearch] = useState<string>('');
  const [selectedType, setSelectedType] = useState<'all' | FacilityType>('all');

  const [rawHospitals, setRawHospitals] = useState<Hospital[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadHospitals = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      setErrorMessage(null);

      try {
        const result = await getUserActiveHospitals({
          search: appliedSearch,
          typeFilter: selectedType,
          page: 1,
          pageSize: 60,
        });
        setRawHospitals(result.hospitals);
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Gagal memuat daftar fasilitas kesehatan dari Supabase.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [appliedSearch, selectedType]
  );

  useEffect(() => {
    void loadHospitals(false);
  }, [loadHospitals]);

  // Reverse geocoding hanya bila koordinat GPS perangkat tersedia
  useEffect(() => {
    let active = true;
    async function resolveArea() {
      if (!location) {
        setDetectedArea(null);
        return;
      }
      try {
        const places = await Location.reverseGeocodeAsync({
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        });
        if (!active) return;
        const first = places[0];
        setDetectedArea(
          first?.city ||
            first?.subregion ||
            first?.district ||
            first?.region ||
            null
        );
      } catch {
        if (active) setDetectedArea(null);
      }
    }
    void resolveArea();
    return () => {
      active = false;
    };
  }, [location]);

  const userCoords = useMemo(() => {
    if (!location) return null;
    return {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
    };
  }, [location]);

  const sortedHospitals = useMemo<HospitalWithDistance[]>(
    () => sortHospitalsByDistance(rawHospitals, userCoords),
    [rawHospitals, userCoords]
  );

  const missingCoordsCount = useMemo(
    () =>
      rawHospitals.filter(
        (h) =>
          typeof h.latitude !== 'number' || typeof h.longitude !== 'number'
      ).length,
    [rawHospitals]
  );

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  const permissionLabel = getPermissionStatusLabel(permissionStatus);

  return (
    <View style={styles.container}>
      {/* Header Soft Gradient Modern */}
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              style={({ pressed }) => [
                styles.headerBackBtn,
                pressed && { opacity: 0.78 },
              ]}
              onPress={handleBack}
            >
              <Ionicons name="arrow-back" size={16} color={finderColors.navy} />
              <Text style={styles.headerBackText}>Kembali</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Perbarui lokasi GPS"
              style={({ pressed }) => [
                styles.gpsRefreshPill,
                pressed && { opacity: 0.84 },
              ]}
              disabled={isLocationLoading}
              onPress={() => {
                void triggerLightImpact();
                void fetchCurrentLocation();
              }}
            >
              {isLocationLoading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="locate" size={14} color="#FFFFFF" />
              )}
              <Text style={styles.gpsRefreshPillText}>
                {location ? 'Perbarui Lokasi' : 'Gunakan GPS'}
              </Text>
            </Pressable>
          </View>

          <Text style={styles.headerTitle}>Hospital Finder</Text>
          <Text style={styles.headerSubtitle}>
            Fasilitas kesehatan aktif dari direktori CareFam.
          </Text>

          {/* Status GPS Ringkas */}
          <View style={styles.locationSummaryBar}>
            <View style={styles.locationSummaryLeft}>
              <Ionicons
                name="navigate-circle-outline"
                size={18}
                color={finderColors.secondary}
              />
              <Text style={styles.locationSummaryText} numberOfLines={1}>
                {isLocationLoading
                  ? 'Mengambil koordinat perangkat...'
                  : location
                  ? detectedArea
                    ? `Lokasi: ${detectedArea}`
                    : `GPS aktif (${location.coords.latitude.toFixed(3)}, ${location.coords.longitude.toFixed(3)})`
                  : 'Aktifkan GPS untuk mengurutkan jarak terdekat'}
              </Text>
            </View>
            <View style={styles.permissionPill}>
              <Text style={styles.permissionPillText}>{permissionLabel}</Text>
            </View>
          </View>

          {/* Search Bar */}
          <View style={styles.searchBox}>
            <Ionicons
              name="search-outline"
              size={18}
              color={finderColors.mutedLight}
            />
            <TextInput
              style={styles.searchInput}
              placeholder="Cari nama rumah sakit, klinik, atau kota..."
              placeholderTextColor={finderColors.mutedLight}
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={() => setAppliedSearch(searchQuery.trim())}
              returnKeyType="search"
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => {
                  setSearchQuery('');
                  setAppliedSearch('');
                }}
              >
                <Ionicons
                  name="close-circle"
                  size={18}
                  color={finderColors.mutedLight}
                />
              </Pressable>
            ) : null}
          </View>
        </LinearGradient>
      </View>

      {/* Filter Jenis Fasilitas */}
      <View style={styles.chipsWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {FACILITY_TYPE_FILTERS.map((typeOption) => {
            const selected = selectedType === typeOption;
            const label = typeOption === 'all' ? 'Semua' : typeOption;
            return (
              <Pressable
                key={typeOption}
                style={[
                  styles.filterChip,
                  selected && styles.filterChipActive,
                ]}
                onPress={() => {
                  if (selectedType !== typeOption) {
                    void triggerSelectionHaptic();
                    setSelectedType(typeOption);
                  }
                }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    selected && styles.filterChipTextActive,
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Daftar Compact Fasilitas */}
      {isLoading && !isRefreshing ? (
        <View style={[styles.listContent, { paddingTop: 12 }]}>
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={finderColors.secondary} />
            <Text style={styles.stateSubtitle}>
              Memuat fasilitas kesehatan dari Supabase...
            </Text>
          </View>
        </View>
      ) : errorMessage ? (
        <View style={styles.listContent}>
          <View style={styles.stateCard}>
            <Ionicons
              name="alert-circle-outline"
              size={32}
              color={finderColors.danger}
            />
            <Text style={styles.stateTitle}>Gagal Memuat Fasilitas</Text>
            <Text style={styles.stateSubtitle}>{errorMessage}</Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => {
                void loadHospitals(false);
              }}
            >
              <Text style={styles.primaryBtnText}>Coba Lagi</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <FlatList
          data={sortedHospitals}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom + 24, 32) },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => {
                void loadHospitals(true);
              }}
              colors={[finderColors.secondary]}
              tintColor={finderColors.secondary}
            />
          }
          ListHeaderComponent={
            <View style={{ gap: 8 }}>
              {locationError ? (
                <View style={styles.errorBanner}>
                  <Ionicons
                    name="location-outline"
                    size={16}
                    color={finderColors.danger}
                  />
                  <Text style={styles.errorBannerText}>
                    {locationError} Pencarian manual tetap tersedia.
                  </Text>
                </View>
              ) : null}

              {missingCoordsCount > 0 ? (
                <View style={styles.infoNoticeBanner}>
                  <Ionicons
                    name="information-circle-outline"
                    size={16}
                    color={finderColors.warning}
                  />
                  <Text style={styles.infoNoticeText}>
                    {missingCoordsCount} fasilitas belum memiliki koordinat di database sehingga jaraknya belum dapat diurutkan. Jarak yang tampil adalah jarak garis lurus (bukan jarak rute perjalanan di Maps).
                  </Text>
                </View>
              ) : userCoords ? (
                <View style={styles.infoNoticeBanner}>
                  <Ionicons
                    name="compass-outline"
                    size={16}
                    color={finderColors.warning}
                  />
                  <Text style={styles.infoNoticeText}>
                    Diurutkan berdasarkan jarak garis lurus dari koordinat GPS Anda. Buka detail untuk melihat rute perjalanan sebenarnya di aplikasi peta.
                  </Text>
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <View style={styles.stateCard}>
              <View style={styles.stateIconCircle}>
                <Ionicons
                  name="medkit-outline"
                  size={26}
                  color={finderColors.secondary}
                />
              </View>
              <Text style={styles.stateTitle}>Fasilitas Tidak Ditemukan</Text>
              <Text style={styles.stateSubtitle}>
                {appliedSearch
                  ? `Tidak ada fasilitas aktif yang cocok dengan "${appliedSearch}".`
                  : 'Belum ada fasilitas kesehatan aktif pada kategori ini.'}
              </Text>
              {appliedSearch || selectedType !== 'all' ? (
                <Pressable
                  style={styles.primaryBtn}
                  onPress={() => {
                    setSearchQuery('');
                    setAppliedSearch('');
                    setSelectedType('all');
                  }}
                >
                  <Text style={styles.primaryBtnText}>Reset Filter</Text>
                </Pressable>
              ) : null}
            </View>
          }
          renderItem={({ item }) => {
            const visual = getFacilityVisual(item.facility_type);
            const addressPreview = [item.address, item.city]
              .filter(Boolean)
              .join(', ');

            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Lihat detail ${item.name}`}
                style={({ pressed }) => [
                  styles.compactCard,
                  pressed && { opacity: 0.9 },
                ]}
                onPress={() => {
                  void triggerLightImpact();
                  router.push({
                    pathname: '/hospitals/[id]',
                    params: {
                      id: item.id,
                      ...(userCoords
                        ? {
                            userLat: String(userCoords.latitude),
                            userLon: String(userCoords.longitude),
                          }
                        : {}),
                    },
                  });
                }}
              >
                <View
                  style={[
                    styles.hospitalIconTile,
                    { backgroundColor: visual.bg },
                  ]}
                >
                  <Ionicons name={visual.icon} size={21} color={visual.text} />
                </View>

                <View style={styles.cardBody}>
                  <View style={styles.cardTopRow}>
                    <View
                      style={[
                        styles.categoryBadge,
                        { backgroundColor: visual.bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.categoryBadgeText,
                          { color: visual.text },
                        ]}
                      >
                        {item.facility_type}
                      </Text>
                    </View>

                    {item.straightLineDistanceKm !== null ? (
                      <View style={styles.distancePill}>
                        <Ionicons
                          name="navigate-outline"
                          size={11}
                          color={finderColors.secondary}
                        />
                        <Text style={styles.distancePillText}>
                          ~{formatStraightLineDistance(item.straightLineDistanceKm)}
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.distanceMissingText}>
                        {userCoords ? 'Tanpa koordinat' : 'Aktif'}
                      </Text>
                    )}
                  </View>

                  <Text style={styles.hospitalName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.hospitalAddress} numberOfLines={1}>
                    {addressPreview}
                  </Text>
                </View>

                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={finderColors.mutedLight}
                />
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}
