import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchWeatherByCoordinates } from '../../services/weatherService';
import type { WeatherData } from '../../types';
import {
  formatIndonesianHeaderDate,
  getTimeBasedGreeting,
  getUserInitials,
} from '../../utils/userDashboard';
import { getWeatherIoniconName } from '../../utils/weather';
import { LocationCard } from '../cards/LocationCard';
import { WeatherCard } from '../cards/WeatherCard';

export const HEALTHCARE_HEADER_COLORS = {
  primary: '#0B2039',
  secondary: '#3878B8',
  softBlue: '#DCEAF8',
  background: '#F5F7FA',
  surface: '#FFFFFF',
  mutedText: '#53687E',
  borderSubtle: '#D3E4F5',
} as const;

type HeaderWeatherStatus =
  | 'loading'
  | 'ready'
  | 'permission_needed'
  | 'permission_denied'
  | 'services_disabled'
  | 'weather_error';

interface ResolvedLocationInfo {
  shortCity: string;
  fullTitle: string;
  fullSubtitle: string;
}

export interface UserDashboardHeaderProps {
  displayName: string;
  avatarUrl?: string;
  isProfileLoading?: boolean;
  refreshTrigger?: number;
  onPressAvatar: () => void;
}

function cleanRegionName(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function shortenCityLabel(raw: string): string {
  return raw
    .replace(/^Kabupaten\s+/i, 'Kab. ')
    .replace(/^Kota\s+Administrasi\s+/i, '')
    .replace(/^Kota\s+/i, '')
    .trim();
}

function resolveLocationInfo(
  places: readonly Location.LocationGeocodedAddress[]
): ResolvedLocationInfo {
  const first = places[0];
  if (!first) {
    return {
      shortCity: 'Lokasi Anda',
      fullTitle: 'Lokasi Perangkat Anda',
      fullSubtitle: 'Detail alamat tidak tersedia',
    };
  }

  const city = cleanRegionName(first.city);
  const subregion = cleanRegionName(first.subregion);
  const district = cleanRegionName(first.district);
  const region = cleanRegionName(first.region);
  const country = cleanRegionName(first.country);

  const primaryArea = city ?? subregion ?? district ?? region ?? 'Lokasi Anda';
  const shortCity = shortenCityLabel(primaryArea);

  const detailParts = [district, city, subregion, region, country].filter(
    (part, index, list): part is string =>
      Boolean(part) &&
      part !== primaryArea &&
      list.indexOf(part) === index
  );

  return {
    shortCity,
    fullTitle: primaryArea,
    fullSubtitle:
      detailParts.length > 0
        ? detailParts.join(', ')
        : 'Cuaca aktual berdasarkan lokasi perangkat',
  };
}

function formatClockHHMM(date: Date): string {
  const hh = date.getHours().toString().padStart(2, '0');
  const mm = date.getMinutes().toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseDeviceLocationError(error: unknown): string {
  if (error instanceof Error) {
    const lowerMsg = error.message.toLowerCase();
    if (
      lowerMsg.includes('location services') ||
      lowerMsg.includes('unsatisfied device settings') ||
      lowerMsg.includes('provider is unavailable')
    ) {
      return 'Layanan lokasi (GPS) sedang mati atau tidak tersedia. Nyalakan GPS lalu coba lagi.';
    }
    if (lowerMsg.includes('permission') || lowerMsg.includes('denied')) {
      return 'Izin akses lokasi tidak diberikan. Izinkan lokasi lalu coba lagi.';
    }
    if (lowerMsg.includes('timeout') || lowerMsg.includes('timed out')) {
      return 'Waktu pengambilan lokasi habis. Pastikan sinyal GPS/internet stabil.';
    }
    return `Gagal mengambil lokasi: ${error.message}`;
  }
  return 'Gagal mengambil lokasi perangkat. Silakan coba lagi.';
}

export const UserDashboardHeader: React.FC<UserDashboardHeaderProps> = ({
  displayName,
  avatarUrl,
  isProfileLoading = false,
  refreshTrigger = 0,
  onPressAvatar,
}) => {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isCompactScreen = width < 360;

  const [now, setNow] = useState<Date>(() => new Date());

  // Single source of truth: Lokasi Perangkat + Cuaca Hari Ini
  const [weatherStatus, setWeatherStatus] =
    useState<HeaderWeatherStatus>('loading');
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherErrorMessage, setWeatherErrorMessage] = useState<string | null>(
    null
  );
  const [currentLocation, setCurrentLocation] =
    useState<Location.LocationObject | null>(null);
  const [permissionStatus, setPermissionStatus] =
    useState<Location.PermissionStatus | null>(null);
  const [locationErrorMessage, setLocationErrorMessage] = useState<
    string | null
  >(null);
  const [locationInfo, setLocationInfo] = useState<ResolvedLocationInfo>({
    shortCity: 'Lokasi Anda',
    fullTitle: 'Lokasi Perangkat Anda',
    fullSubtitle: 'Cuaca aktual berdasarkan lokasi perangkat',
  });
  const [lastUpdatedTime, setLastUpdatedTime] = useState<string | null>(null);

  const [isWeatherSheetVisible, setIsWeatherSheetVisible] =
    useState<boolean>(false);
  const [isLocationDetailOpen, setIsLocationDetailOpen] =
    useState<boolean>(false);

  const isFetchingRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    const clockInterval = setInterval(() => {
      if (isMountedRef.current) {
        setNow(new Date());
      }
    }, 60_000);

    return () => {
      isMountedRef.current = false;
      clearInterval(clockInterval);
    };
  }, []);

  /**
   * Satu alur sinkron untuk lokasi perangkat (foreground GPS) + cuaca Open-Meteo:
   * setiap pembaruan lokasi otomatis memperbarui header, WeatherCard, dan Detail Lokasi.
   */
  const loadWeatherAndLocation = useCallback(
    async (requestPermissionIfNeeded: boolean) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;

      if (isMountedRef.current) {
        setWeatherStatus('loading');
        setWeatherErrorMessage(null);
        setLocationErrorMessage(null);
      }

      try {
        let perm = await Location.getForegroundPermissionsAsync();

        if (
          perm.status !== Location.PermissionStatus.GRANTED &&
          requestPermissionIfNeeded &&
          perm.canAskAgain
        ) {
          perm = await Location.requestForegroundPermissionsAsync();
        }

        if (!isMountedRef.current) return;

        setPermissionStatus(perm.status);

        if (perm.status !== Location.PermissionStatus.GRANTED) {
          setWeather(null);
          setCurrentLocation(null);
          const isPermanentDeny =
            perm.status === Location.PermissionStatus.DENIED &&
            !perm.canAskAgain;

          if (requestPermissionIfNeeded || isPermanentDeny) {
            setLocationErrorMessage(
              isPermanentDeny
                ? 'Izin lokasi ditolak secara permanen. Aktifkan izin lokasi CareFam melalui Pengaturan perangkat.'
                : 'Izin lokasi ditolak. Berikan izin lokasi saat aplikasi digunakan untuk melihat koordinat dan cuaca.'
            );
          }

          setWeatherStatus(
            isPermanentDeny ? 'permission_denied' : 'permission_needed'
          );
          return;
        }

        if (Platform.OS !== 'web') {
          const servicesEnabled = await Location.hasServicesEnabledAsync();
          if (!isMountedRef.current) return;

          if (!servicesEnabled) {
            setWeather(null);
            setCurrentLocation(null);
            setLocationErrorMessage(
              'Layanan lokasi (GPS) perangkat sedang mati. Nyalakan GPS lalu tekan Coba Lagi.'
            );
            setWeatherStatus('services_disabled');
            return;
          }
        }

        let position: Location.LocationObject;
        try {
          position = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          });
        } catch (locErr: unknown) {
          if (!isMountedRef.current) return;
          setWeather(null);
          setLocationErrorMessage(parseDeviceLocationError(locErr));
          setWeatherStatus('services_disabled');
          return;
        }

        if (!isMountedRef.current) return;

        setCurrentLocation(position);
        const { latitude, longitude } = position.coords;

        const [weatherResult, geocodeResult] = await Promise.allSettled([
          fetchWeatherByCoordinates(latitude, longitude),
          Platform.OS !== 'web'
            ? Location.reverseGeocodeAsync({ latitude, longitude })
            : Promise.resolve([] as Location.LocationGeocodedAddress[]),
        ]);

        if (!isMountedRef.current) return;

        const resolvedLoc =
          geocodeResult.status === 'fulfilled'
            ? resolveLocationInfo(geocodeResult.value)
            : {
                shortCity: 'Lokasi Anda',
                fullTitle: 'Lokasi Perangkat Anda',
                fullSubtitle: 'Cuaca aktual berdasarkan koordinat perangkat',
              };
        setLocationInfo(resolvedLoc);

        if (weatherResult.status !== 'fulfilled') {
          setWeather(null);
          setWeatherErrorMessage(
            weatherResult.reason instanceof Error
              ? weatherResult.reason.message
              : 'Gagal memuat data cuaca. Periksa koneksi internet Anda.'
          );
          setWeatherStatus('weather_error');
          return;
        }

        setWeather(weatherResult.value);
        setLastUpdatedTime(formatClockHHMM(new Date()));
        setWeatherStatus('ready');
      } catch (err: unknown) {
        if (!isMountedRef.current) return;
        setWeather(null);
        setWeatherErrorMessage(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data cuaca. Periksa koneksi internet Anda.'
        );
        setWeatherStatus('weather_error');
      } finally {
        isFetchingRef.current = false;
      }
    },
    []
  );

  // Periksa izin lokasi secara pasif saat mount (tidak memaksa popup otomatis)
  useEffect(() => {
    setNow(new Date());
    void loadWeatherAndLocation(false);
  }, [loadWeatherAndLocation, refreshTrigger]);

  const handleWeatherChipPress = () => {
    setIsWeatherSheetVisible(true);
  };

  // Pembaruan manual (baik dari Perbarui Cuaca maupun Ambil Ulang Lokasi) selalu menyinkronkan keduanya
  const handleSyncLocationAndWeather = () => {
    void loadWeatherAndLocation(true);
  };

  const greeting = getTimeBasedGreeting(now);
  const formattedDate = formatIndonesianHeaderDate(now);
  const initials = getUserInitials(displayName);
  const avatarSize = isCompactScreen ? 36 : 38;

  const renderWeatherChipContent = () => {
    if (weatherStatus === 'loading') {
      return (
        <View style={styles.weatherStateRow}>
          <ActivityIndicator
            size="small"
            color={HEALTHCARE_HEADER_COLORS.secondary}
          />
          <Text style={styles.weatherMetaText} numberOfLines={1}>
            Memuat
          </Text>
        </View>
      );
    }

    if (weatherStatus === 'ready' && weather) {
      return (
        <View style={styles.weatherReadyContent}>
          <View style={styles.weatherTopRow}>
            <Ionicons
              name={getWeatherIoniconName(weather.weatherCode)}
              size={isCompactScreen ? 17 : 19}
              color={HEALTHCARE_HEADER_COLORS.secondary}
            />
            <Text
              style={[
                styles.temperatureText,
                isCompactScreen && styles.temperatureTextCompact,
              ]}
              numberOfLines={1}
            >
              {Math.round(weather.temperature)}°C
            </Text>
          </View>
          <View style={styles.locationRow}>
            <Ionicons
              name="location-outline"
              size={11}
              color={HEALTHCARE_HEADER_COLORS.secondary}
            />
            <Text
              style={styles.locationText}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {locationInfo.shortCity}
            </Text>
          </View>
        </View>
      );
    }

    if (weatherStatus === 'permission_needed') {
      return (
        <View style={styles.weatherFallbackContent}>
          <View style={styles.weatherTopRow}>
            <Ionicons
              name="locate-outline"
              size={15}
              color={HEALTHCARE_HEADER_COLORS.secondary}
            />
            <Text style={styles.weatherFallbackTitle} numberOfLines={1}>
              Lokasi
            </Text>
          </View>
          <Text style={styles.weatherMetaText} numberOfLines={1}>
            Ketuk izin
          </Text>
        </View>
      );
    }

    if (weatherStatus === 'permission_denied') {
      return (
        <View style={styles.weatherFallbackContent}>
          <View style={styles.weatherTopRow}>
            <Ionicons
              name="location-outline"
              size={15}
              color={HEALTHCARE_HEADER_COLORS.mutedText}
            />
            <Text style={styles.weatherFallbackTitle} numberOfLines={1}>
              Nonaktif
            </Text>
          </View>
          <Text style={styles.weatherMetaText} numberOfLines={1}>
            Izin lokasi
          </Text>
        </View>
      );
    }

    if (weatherStatus === 'services_disabled') {
      return (
        <View style={styles.weatherFallbackContent}>
          <View style={styles.weatherTopRow}>
            <Ionicons
              name="navigate-outline"
              size={15}
              color={HEALTHCARE_HEADER_COLORS.secondary}
            />
            <Text style={styles.weatherFallbackTitle} numberOfLines={1}>
              GPS Mati
            </Text>
          </View>
          <Text style={styles.weatherMetaText} numberOfLines={1}>
            Ketuk detail
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.weatherFallbackContent}>
        <View style={styles.weatherTopRow}>
          <Ionicons
            name="cloud-offline-outline"
            size={15}
            color={HEALTHCARE_HEADER_COLORS.secondary}
          />
          <Text style={styles.weatherFallbackTitle} numberOfLines={1}>
            Cuaca
          </Text>
        </View>
        <Text style={styles.weatherMetaText} numberOfLines={1}>
          Ketuk ulang
        </Text>
      </View>
    );
  };

  return (
    <>
      <View style={styles.headerOuterShadow}>
        <LinearGradient
          colors={['#CFE4FA', '#E5F0FC', '#F7FAFE']}
          locations={[0, 0.56, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.headerGradient,
            {
              paddingTop: Math.max(insets.top + 10, 18),
              paddingHorizontal: isCompactScreen ? 14 : 18,
            },
          ]}
        >
          {/* Bentuk Abstrak Lembut */}
          <View pointerEvents="none" style={styles.abstractOrbTopRight} />
          <View pointerEvents="none" style={styles.abstractOrbBottomLeft} />
          <View pointerEvents="none" style={styles.abstractHighlightRing} />

          {/* Baris Atas: Logo CareFam + Tanggal */}
          <View style={styles.topMetaRow}>
            <View style={styles.brandRow}>
              <Image
                source={require('../../assets/images/carefam-logo-card.png')}
                style={styles.brandLogo}
                resizeMode="contain"
              />
              <Text style={styles.brandName}>CareFam</Text>
            </View>

            <View style={styles.dateGlassPill}>
              <Ionicons
                name="calendar-outline"
                size={12}
                color={HEALTHCARE_HEADER_COLORS.secondary}
              />
              <Text style={styles.dateGlassText} numberOfLines={1}>
                {formattedDate}
              </Text>
            </View>
          </View>

          {/* Kartu Profil & Cuaca yang Lega */}
          <View style={styles.heroGlassCard}>
            <View style={styles.profileLeft}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Buka halaman profil pengguna"
                hitSlop={6}
                onPress={onPressAvatar}
                style={({ pressed }) => [
                  styles.avatarButton,
                  {
                    width: avatarSize,
                    height: avatarSize,
                    borderRadius: avatarSize / 2,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                {avatarUrl ? (
                  <Image
                    source={{ uri: avatarUrl }}
                    style={{
                      width: avatarSize - 4,
                      height: avatarSize - 4,
                      borderRadius: (avatarSize - 4) / 2,
                    }}
                  />
                ) : (
                  <LinearGradient
                    colors={['#DCEAF8', '#BFD9F5']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[
                      styles.avatarFallback,
                      {
                        width: avatarSize - 4,
                        height: avatarSize - 4,
                        borderRadius: (avatarSize - 4) / 2,
                      },
                    ]}
                  >
                    <Text style={styles.avatarInitials}>{initials}</Text>
                  </LinearGradient>
                )}
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Buka halaman profil pengguna"
                onPress={onPressAvatar}
                style={styles.profileTextColumn}
              >
                <Text style={styles.greetingText} numberOfLines={1}>
                  {greeting}
                </Text>
                <Text
                  style={[
                    styles.userNameText,
                    isCompactScreen && styles.userNameTextCompact,
                  ]}
                  numberOfLines={2}
                >
                  {isProfileLoading && !displayName ? 'Memuat...' : displayName}
                </Text>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Lihat detail cuaca dan lokasi"
              onPress={handleWeatherChipPress}
              style={({ pressed }) => [
                styles.weatherPill,
                isCompactScreen && styles.weatherPillCompact,
                { opacity: pressed ? 0.82 : 1 },
              ]}
            >
              {renderWeatherChipContent()}
            </Pressable>
          </View>
        </LinearGradient>
      </View>

      {/* Bottom Sheet Cuaca Hari Ini + Collapsible Detail Lokasi (Scrollable, Single Source of Truth) */}
      <Modal
        visible={isWeatherSheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsWeatherSheetVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setIsWeatherSheetVisible(false)}
        >
          <Pressable
            style={[
              styles.weatherSheet,
              { paddingBottom: Math.max(insets.bottom + 16, 22) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHandle} />

            <View style={styles.sheetHeaderRow}>
              <Text style={styles.sheetTitle}>Cuaca Hari Ini</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tutup detail cuaca"
                hitSlop={8}
                onPress={() => setIsWeatherSheetVisible(false)}
              >
                <Ionicons
                  name="close"
                  size={22}
                  color={HEALTHCARE_HEADER_COLORS.primary}
                />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              bounces={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.sheetScrollContent}
            >
              {/* Bagian 1: WeatherCard (Single Source of Truth) */}
              {weatherStatus === 'ready' ||
              weatherStatus === 'loading' ||
              weatherStatus === 'weather_error' ? (
                <WeatherCard
                  embedded
                  weatherData={weather}
                  isLoadingOverride={weatherStatus === 'loading'}
                  errorMessageOverride={
                    weatherStatus === 'weather_error'
                      ? weatherErrorMessage
                      : null
                  }
                  lastUpdatedOverride={lastUpdatedTime}
                  locationTitle={locationInfo.fullTitle}
                  locationSubtitle={locationInfo.fullSubtitle}
                  onRefreshOverride={handleSyncLocationAndWeather}
                />
              ) : (
                <View style={styles.sheetStateBox}>
                  <View style={styles.sheetStateIconWrap}>
                    <Ionicons
                      name={
                        weatherStatus === 'services_disabled'
                          ? 'navigate-outline'
                          : 'location-outline'
                      }
                      size={24}
                      color={HEALTHCARE_HEADER_COLORS.secondary}
                    />
                  </View>
                  <Text style={styles.sheetStateTitle}>
                    {weatherStatus === 'permission_needed'
                      ? 'Izin Lokasi Diperlukan'
                      : weatherStatus === 'permission_denied'
                        ? 'Izin Lokasi Ditolak'
                        : 'Layanan GPS Nonaktif'}
                  </Text>
                  <Text style={styles.sheetStateDesc}>
                    {weatherStatus === 'permission_needed'
                      ? 'Berikan izin lokasi saat aplikasi digunakan agar CareFam menampilkan cuaca sesuai lokasi Anda.'
                      : weatherStatus === 'permission_denied'
                        ? 'Aktifkan izin lokasi CareFam melalui Pengaturan perangkat Anda untuk melihat cuaca lokal.'
                        : 'Nyalakan GPS pada perangkat Anda lalu coba muat ulang.'}
                  </Text>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Aktifkan lokasi atau coba lagi"
                    style={({ pressed }) => [
                      styles.sheetPrimaryButton,
                      { opacity: pressed ? 0.85 : 1 },
                    ]}
                    onPress={handleSyncLocationAndWeather}
                  >
                    <Ionicons
                      name={
                        weatherStatus === 'permission_needed'
                          ? 'locate-outline'
                          : 'refresh-outline'
                      }
                      size={17}
                      color="#FFFFFF"
                    />
                    <Text style={styles.sheetPrimaryButtonText}>
                      {weatherStatus === 'permission_needed'
                        ? 'Aktifkan Lokasi'
                        : 'Coba Lagi'}
                    </Text>
                  </Pressable>
                </View>
              )}

              {/* Bagian 2: Collapsible Detail Lokasi (LocationCard dengan Single Source of Truth) */}
              <View style={styles.locationAccordionSection}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    isLocationDetailOpen
                      ? 'Tutup Detail Lokasi'
                      : 'Buka Detail Lokasi'
                  }
                  accessibilityState={{ expanded: isLocationDetailOpen }}
                  onPress={() => setIsLocationDetailOpen((prev) => !prev)}
                  style={({ pressed }) => [
                    styles.accordionHeader,
                    { opacity: pressed ? 0.78 : 1 },
                  ]}
                >
                  <View style={styles.accordionHeaderLeft}>
                    <View style={styles.accordionIconBadge}>
                      <Ionicons
                        name="compass-outline"
                        size={16}
                        color={HEALTHCARE_HEADER_COLORS.secondary}
                      />
                    </View>
                    <Text style={styles.accordionTitle}>Detail Lokasi</Text>
                  </View>

                  <Ionicons
                    name={isLocationDetailOpen ? 'chevron-up' : 'chevron-down'}
                    size={18}
                    color={HEALTHCARE_HEADER_COLORS.mutedText}
                  />
                </Pressable>

                {isLocationDetailOpen ? (
                  <LocationCard
                    embedded
                    locationOverride={currentLocation}
                    permissionStatusOverride={permissionStatus}
                    isLoadingOverride={weatherStatus === 'loading'}
                    errorMessageOverride={locationErrorMessage}
                    onFetchLocationOverride={handleSyncLocationAndWeather}
                  />
                ) : null}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  headerOuterShadow: {
    backgroundColor: HEALTHCARE_HEADER_COLORS.background,
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
    ...Platform.select({
      ios: {
        shadowColor: HEALTHCARE_HEADER_COLORS.primary,
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.07,
        shadowRadius: 16,
      },
      android: {
        elevation: 4,
      },
      web: {
        boxShadow: '0px 6px 18px rgba(11, 32, 57, 0.07)',
      },
    }),
  },
  headerGradient: {
    paddingBottom: 20,
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
    overflow: 'hidden',
    position: 'relative',
  },
  abstractOrbTopRight: {
    position: 'absolute',
    top: -42,
    right: -30,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
  },
  abstractOrbBottomLeft: {
    position: 'absolute',
    bottom: -56,
    left: -34,
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: 'rgba(56, 120, 184, 0.09)',
  },
  abstractHighlightRing: {
    position: 'absolute',
    top: 12,
    right: 64,
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.65)',
  },
  topMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 16,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandLogo: {
    width: 26,
    height: 26,
    borderRadius: 7,
  },
  brandName: {
    fontSize: 16,
    fontWeight: '800',
    color: HEALTHCARE_HEADER_COLORS.primary,
    letterSpacing: -0.3,
  },
  dateGlassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  dateGlassText: {
    fontSize: 11,
    fontWeight: '600',
    color: HEALTHCARE_HEADER_COLORS.primary,
  },
  heroGlassCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 84,
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 15,
  },
  profileLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatarButton: {
    backgroundColor: HEALTHCARE_HEADER_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: HEALTHCARE_HEADER_COLORS.surface,
    flexShrink: 0,
    ...Platform.select({
      ios: {
        shadowColor: HEALTHCARE_HEADER_COLORS.primary,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 5,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  avatarFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    fontSize: 13,
    fontWeight: '700',
    color: HEALTHCARE_HEADER_COLORS.primary,
    letterSpacing: 0.2,
  },
  profileTextColumn: {
    flex: 1,
    minWidth: 0,
  },
  greetingText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: HEALTHCARE_HEADER_COLORS.secondary,
    marginBottom: 3,
  },
  userNameText: {
    fontSize: 15.5,
    lineHeight: 20,
    fontWeight: '700',
    color: HEALTHCARE_HEADER_COLORS.primary,
    letterSpacing: -0.2,
  },
  userNameTextCompact: {
    fontSize: 14.5,
    lineHeight: 19,
  },
  weatherPill: {
    flexShrink: 0,
    maxWidth: '38%',
    minWidth: 94,
    backgroundColor: 'rgba(237, 245, 253, 0.9)',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  weatherPillCompact: {
    minWidth: 84,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  weatherStateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  weatherReadyContent: {
    alignItems: 'flex-end',
  },
  weatherFallbackContent: {
    alignItems: 'flex-end',
  },
  weatherTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  temperatureText: {
    fontSize: 15.5,
    fontWeight: '800',
    color: HEALTHCARE_HEADER_COLORS.primary,
    letterSpacing: -0.3,
  },
  temperatureTextCompact: {
    fontSize: 14.5,
  },
  weatherFallbackTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    color: HEALTHCARE_HEADER_COLORS.primary,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 3,
    maxWidth: '100%',
  },
  locationText: {
    fontSize: 11,
    fontWeight: '500',
    color: HEALTHCARE_HEADER_COLORS.mutedText,
    flexShrink: 1,
  },
  weatherMetaText: {
    fontSize: 10.5,
    fontWeight: '500',
    color: HEALTHCARE_HEADER_COLORS.mutedText,
    marginTop: 2,
  },
  // ===== Bottom Sheet Cuaca + Detail Lokasi =====
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 32, 57, 0.36)',
    justifyContent: 'flex-end',
  },
  weatherSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    maxHeight: '85%',
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#DCEAF8',
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: HEALTHCARE_HEADER_COLORS.primary,
  },
  sheetScrollContent: {
    paddingBottom: 6,
  },
  sheetStateBox: {
    alignItems: 'center',
    paddingVertical: 14,
    gap: 8,
  },
  sheetStateIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#EDF4FC',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  sheetStateTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: HEALTHCARE_HEADER_COLORS.primary,
    textAlign: 'center',
  },
  sheetStateDesc: {
    fontSize: 13,
    color: HEALTHCARE_HEADER_COLORS.mutedText,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 8,
  },
  sheetPrimaryButton: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: HEALTHCARE_HEADER_COLORS.primary,
    borderRadius: 16,
    paddingVertical: 13,
    paddingHorizontal: 16,
  },
  sheetPrimaryButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  locationAccordionSection: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#EEF4FA',
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  accordionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  accordionIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#EDF4FC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accordionTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: HEALTHCARE_HEADER_COLORS.primary,
  },
});
