// RUBRIK: Modul 3 — Asynchronous Programming (Naufal: async/await, Syahrial: Promise .then())

import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Pressable,
} from 'react-native';
import { loadCurrentWeather } from '../../services/weatherAsync';
import { getWeatherWithPromise } from '../../services/weatherPromise';
import {
  getWeatherDescription,
  getWeatherIoniconName,
} from '../../utils/weather';
import type { WeatherData } from '../../types';
import { colors, spacing, radius, typography } from '../../constants/theme';

export interface WeatherCardProps {
  /**
   * Opsional: Handler eksternal untuk mendemonstrasikan variasi alur asynchronous
   * tanpa double fetch otomatis.
   */
  onCustomFetch?: () => Promise<WeatherData>;
  /**
   * Mode terkontrol (single source of truth bersama Header Beranda):
   * bila `embedded` atau `weatherData !== undefined`, komponen menggunakan data dari parent.
   */
  weatherData?: WeatherData | null;
  isLoadingOverride?: boolean;
  errorMessageOverride?: string | null;
  lastUpdatedOverride?: string | null;
  locationTitle?: string;
  locationSubtitle?: string;
  onRefreshOverride?: () => void;
  /** Tampilan flat tanpa border/card luar saat ditampilkan di dalam bottom sheet */
  embedded?: boolean;
}

export const WeatherCard: React.FC<WeatherCardProps> = ({
  onCustomFetch,
  weatherData,
  isLoadingOverride,
  errorMessageOverride,
  lastUpdatedOverride,
  locationTitle,
  locationSubtitle,
  onRefreshOverride,
  embedded = false,
}) => {
  const isControlled =
    embedded ||
    weatherData !== undefined ||
    onRefreshOverride !== undefined;

  const [internalWeather, setInternalWeather] = useState<WeatherData | null>(
    null
  );
  const [internalLoading, setInternalLoading] = useState<boolean>(!isControlled);
  const [internalError, setInternalError] = useState<string | null>(null);
  const [internalLastUpdated, setInternalLastUpdated] = useState<string | null>(
    null
  );

  const handleInitialLoad = useCallback(async () => {
    setInternalLoading(true);
    setInternalError(null);

    try {
      const data: WeatherData = onCustomFetch
        ? await onCustomFetch()
        : await loadCurrentWeather();

      setInternalWeather(data);
      const now = new Date();
      setInternalLastUpdated(
        `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke layanan cuaca. Periksa koneksi internet Anda.';
      setInternalError(message);
    } finally {
      setInternalLoading(false);
    }
  }, [onCustomFetch]);

  const handleRefreshWithPromise = useCallback(() => {
    if (onRefreshOverride) {
      onRefreshOverride();
      return;
    }

    setInternalLoading(true);
    setInternalError(null);

    const promiseSource = onCustomFetch
      ? onCustomFetch()
      : getWeatherWithPromise();

    promiseSource
      .then((data: WeatherData) => {
        setInternalWeather(data);
        const now = new Date();
        setInternalLastUpdated(
          `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`
        );
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error
            ? err.message
            : 'Gagal terhubung ke layanan cuaca. Periksa koneksi internet Anda.';
        setInternalError(message);
      })
      .finally(() => {
        setInternalLoading(false);
      });
  }, [onCustomFetch, onRefreshOverride]);

  useEffect(() => {
    if (isControlled) {
      return;
    }

    let isMounted = true;

    async function initialLoad() {
      if (isMounted) {
        await handleInitialLoad();
      }
    }

    initialLoad();

    return () => {
      isMounted = false;
    };
  }, [handleInitialLoad, isControlled]);

  const weather = isControlled ? (weatherData ?? null) : internalWeather;
  const isLoading = isControlled ? Boolean(isLoadingOverride) : internalLoading;
  const errorMessage = isControlled
    ? (errorMessageOverride ?? null)
    : internalError;
  const lastUpdated = isControlled
    ? (lastUpdatedOverride ?? null)
    : internalLastUpdated;

  const resolvedLocationTitle = locationTitle || 'Lokasi Anda';
  const resolvedLocationSubtitle =
    locationSubtitle || 'Informasi cuaca terkini';

  return (
    <View style={embedded ? styles.embeddedContainer : styles.cardContainer}>
      {/* Lokasi Lengkap & Waktu Pembaruan */}
      <View style={[styles.headerRow, embedded && styles.embeddedHeaderRow]}>
        <View style={styles.locationContainer}>
          <View style={styles.locationIconBadge}>
            <Ionicons name="location-outline" size={16} color="#3878B8" />
          </View>
          <View style={styles.locationTextWrap}>
            <Text style={styles.cityText} numberOfLines={2}>
              {resolvedLocationTitle}
            </Text>
            <Text style={styles.subtitleText} numberOfLines={2}>
              {resolvedLocationSubtitle}
            </Text>
          </View>
        </View>

        {lastUpdated && !isLoading && !errorMessage ? (
          <Text style={styles.timeBadge}>{lastUpdated}</Text>
        ) : null}
      </View>

      {/* State 1: LOADING */}
      {isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color="#3878B8" />
          <Text style={styles.loadingText}>Mengambil data cuaca terkini...</Text>
        </View>
      ) : null}

      {/* State 2: ERROR */}
      {!isLoading && errorMessage ? (
        <View style={styles.errorContainer}>
          <Ionicons name="cloud-offline-outline" size={24} color="#DC2626" />
          <Text style={styles.errorTitle}>Gagal Memuat Cuaca</Text>
          <Text style={styles.errorMessage}>{errorMessage}</Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Coba Lagi"
            style={({ pressed }) => [
              styles.retryButton,
              { opacity: pressed ? 0.85 : 1.0 },
            ]}
            onPress={handleRefreshWithPromise}
          >
            <Text style={styles.retryButtonText}>Coba Lagi</Text>
          </Pressable>
        </View>
      ) : null}

      {/* State 3: SUCCESS */}
      {!isLoading && !errorMessage && weather ? (
        <View style={styles.contentContainer}>
          <View style={styles.mainWeatherRow}>
            <View style={styles.tempGroup}>
              <View style={styles.weatherIconCircle}>
                <Ionicons
                  name={getWeatherIoniconName(weather.weatherCode)}
                  size={28}
                  color="#3878B8"
                />
              </View>
              <View>
                <Text style={styles.temperatureText}>
                  {Math.round(weather.temperature)}°C
                </Text>
                <Text style={styles.conditionText}>
                  {getWeatherDescription(weather.weatherCode)}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.metricsRow}>
            <View style={styles.metricTile}>
              <Ionicons name="thermometer-outline" size={16} color="#3878B8" />
              <Text style={styles.metricLabel}>Terasa Seperti</Text>
              <Text style={styles.metricValue}>
                {Math.round(weather.apparentTemperature)}°C
              </Text>
            </View>
            <View style={styles.metricTile}>
              <Ionicons name="water-outline" size={16} color="#3878B8" />
              <Text style={styles.metricLabel}>Kelembapan</Text>
              <Text style={styles.metricValue}>{weather.relativeHumidity}%</Text>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Perbarui Data Cuaca"
            style={({ pressed }) => [
              styles.refreshButton,
              { opacity: pressed ? 0.85 : 1.0 },
            ]}
            onPress={handleRefreshWithPromise}
          >
            <Ionicons name="refresh-outline" size={16} color="#FFFFFF" />
            <Text style={styles.refreshButtonText}>Perbarui Cuaca</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  embeddedContainer: {
    backgroundColor: 'transparent',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 14,
  },
  embeddedHeaderRow: {
    marginBottom: 16,
  },
  locationContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  locationIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#EDF4FC',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  locationTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  cityText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0B2039',
    lineHeight: 20,
  },
  subtitleText: {
    fontSize: 12.5,
    color: '#53687E',
    marginTop: 2,
    lineHeight: 17,
  },
  timeBadge: {
    fontSize: 11.5,
    color: '#3878B8',
    fontWeight: '700',
    backgroundColor: '#EDF4FC',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
    flexShrink: 0,
  },
  loadingContainer: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: spacing.sm,
    fontSize: 13,
    color: '#53687E',
  },
  errorContainer: {
    paddingVertical: spacing.md,
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderRadius: 16,
    paddingHorizontal: spacing.md,
    gap: 6,
  },
  errorTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#DC2626',
  },
  errorMessage: {
    fontSize: 12.5,
    color: '#53687E',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 4,
  },
  retryButton: {
    backgroundColor: '#0B2039',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 14,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  contentContainer: {
    gap: 14,
  },
  mainWeatherRow: {
    backgroundColor: '#EEF5FD',
    borderRadius: 18,
    padding: 16,
  },
  tempGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  weatherIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  temperatureText: {
    fontSize: 30,
    fontWeight: '800',
    color: '#0B2039',
    letterSpacing: -0.6,
  },
  conditionText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#3878B8',
    marginTop: 1,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  metricTile: {
    flex: 1,
    backgroundColor: '#F5F7FA',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  metricLabel: {
    fontSize: 11.5,
    color: '#53687E',
    fontWeight: '500',
  },
  metricValue: {
    fontSize: typography.body,
    fontWeight: '700',
    color: '#0B2039',
  },
  refreshButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0B2039',
    paddingVertical: 13,
    borderRadius: 16,
  },
  refreshButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
