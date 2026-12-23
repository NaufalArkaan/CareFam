// RUBRIK: Modul 5 — Native Device Access: Expo Location / GPS (Naufal)

import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { colors, radius, spacing, typography } from '../../constants/theme';
import {
  getPermissionStatusLabel,
  useCurrentLocation,
} from '../../hooks/useCurrentLocation';
import { PrimaryButton } from '../common/PrimaryButton';

export interface LocationCardProps {
  /** Mode terkontrol (single source of truth bersama Header & Bottom Sheet Cuaca) */
  locationOverride?: Location.LocationObject | null;
  permissionStatusOverride?: Location.PermissionStatus | null;
  isLoadingOverride?: boolean;
  errorMessageOverride?: string | null;
  onFetchLocationOverride?: () => void;
  /** Mode compact/flat untuk ditampilkan di dalam collapsible Detail Lokasi */
  embedded?: boolean;
}

/**
 * Memformat timestamp milidetik dari LocationObject menjadi jam lokal (HH:MM:SS).
 */
function formatLocationTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const seconds = date.getSeconds().toString().padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

/**
 * CHECKPOINT 3: Komponen UI LocationCard (CareFam Theme)
 *
 * Menampilkan:
 * - Status foreground permission (Belum Diminta / Diizinkan / Ditolak)
 * - Conditional rendering saat lokasi masih null
 * - Koordinat latitude, longitude, dan accuracy (meter jika tersedia)
 * - Waktu pembaruan lokasi (HH:MM:SS)
 * - State loading, error, tombol Ambil Lokasi Saya, Ambil Ulang Lokasi, dan Coba Lagi
 */
export const LocationCard: React.FC<LocationCardProps> = ({
  locationOverride,
  permissionStatusOverride,
  isLoadingOverride,
  errorMessageOverride,
  onFetchLocationOverride,
  embedded = false,
}) => {
  const internal = useCurrentLocation();

  const isControlled =
    embedded ||
    locationOverride !== undefined ||
    permissionStatusOverride !== undefined ||
    onFetchLocationOverride !== undefined;

  const location = isControlled ? (locationOverride ?? null) : internal.location;
  const permissionStatus = isControlled
    ? (permissionStatusOverride ?? null)
    : internal.permissionStatus;
  const isLoading = isControlled ? Boolean(isLoadingOverride) : internal.isLoading;
  const errorMessage = isControlled
    ? (errorMessageOverride ?? null)
    : internal.errorMessage;
  const fetchCurrentLocation = onFetchLocationOverride ?? internal.fetchCurrentLocation;

  const statusLabel = getPermissionStatusLabel(permissionStatus);
  const isGranted = permissionStatus === Location.PermissionStatus.GRANTED;
  const isDenied = permissionStatus === Location.PermissionStatus.DENIED;

  return (
    <View style={embedded ? styles.embeddedContainer : styles.cardContainer}>
      {/* Baris Status Izin Lokasi */}
      <View style={[styles.headerRow, embedded && styles.embeddedHeaderRow]}>
        <View style={styles.titleRow}>
          <View style={styles.iconBadge}>
            <Ionicons name="navigate-outline" size={15} color="#3878B8" />
          </View>
          <View style={styles.titleTextWrap}>
            <Text style={styles.titleText}>Status Izin GPS</Text>
            {!embedded ? (
              <Text style={styles.subtitleText}>
                Akses lokasi foreground manual
              </Text>
            ) : null}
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
            {statusLabel}
          </Text>
        </View>
      </View>

      {/* State 1: LOADING */}
      {isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color="#3878B8" />
          <Text style={styles.loadingText}>
            Memperbarui koordinat GPS dan cuaca...
          </Text>
        </View>
      ) : null}

      {/* State 2: ERROR / PERMISSION DITOLAK */}
      {!isLoading && errorMessage ? (
        <View style={styles.errorContainer}>
          <Ionicons name="alert-circle-outline" size={20} color="#DC2626" />
          <Text style={styles.errorTitle}>Lokasi Tidak Dapat Diambil</Text>
          <Text style={styles.errorMessage}>{errorMessage}</Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Coba Lagi Ambil Lokasi"
            style={({ pressed }) => [
              styles.retryButton,
              { opacity: pressed ? 0.85 : 1.0 },
            ]}
            onPress={fetchCurrentLocation}
          >
            <Text style={styles.retryButtonText}>Coba Lagi</Text>
          </Pressable>
        </View>
      ) : null}

      {/* State 3: CONDITIONAL RENDERING — LOKASI MASIH NULL (IDLE) */}
      {!isLoading && !errorMessage && location === null ? (
        <View style={styles.emptyStateBox}>
          <Text style={styles.emptyStateText}>
            Koordinat lokasi belum diambil. Tekan tombol di bawah untuk meminta
            izin lokasi foreground dan menyinkronkan lokasi serta cuaca.
          </Text>
        </View>
      ) : null}

      {/* State 4: SUCCESS — LOKASI TERSEDIA */}
      {!isLoading && !errorMessage && location !== null ? (
        <View style={styles.coordsWrapper}>
          <View style={styles.coordsGrid}>
            <View style={styles.coordItem}>
              <Text style={styles.coordLabel}>Latitude</Text>
              <Text style={styles.coordValue} numberOfLines={1}>
                {location.coords.latitude.toFixed(6)}
              </Text>
            </View>

            <View style={styles.coordItem}>
              <Text style={styles.coordLabel}>Longitude</Text>
              <Text style={styles.coordValue} numberOfLines={1}>
                {location.coords.longitude.toFixed(6)}
              </Text>
            </View>
          </View>

          <View style={styles.accuracyRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.coordLabel}>Akurasi GPS</Text>
              <Text style={styles.accuracyValue}>
                {location.coords.accuracy !== null
                  ? `±${Math.round(location.coords.accuracy)} meter`
                  : 'Tidak tersedia'}
              </Text>
            </View>
            <View style={styles.timestampCol}>
              <Text style={styles.coordLabel}>Diperbarui</Text>
              <Text style={styles.timestampText}>
                {formatLocationTimestamp(location.timestamp)}
              </Text>
            </View>
          </View>
        </View>
      ) : null}

      {/* Tombol Aksi Utama (Manual Trigger, Non-Polling) */}
      {!errorMessage || isLoading ? (
        embedded ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              location !== null ? 'Ambil Ulang Lokasi' : 'Ambil Lokasi Saya'
            }
            disabled={isLoading}
            style={({ pressed }) => [
              styles.embeddedActionButton,
              isLoading && styles.actionButtonDisabled,
              { opacity: pressed ? 0.82 : 1 },
            ]}
            onPress={fetchCurrentLocation}
          >
            <Ionicons name="locate-outline" size={16} color="#0B2039" />
            <Text style={styles.embeddedActionText}>
              {isLoading
                ? 'Mengambil Lokasi...'
                : location !== null
                  ? 'Ambil Ulang Lokasi'
                  : 'Ambil Lokasi Saya'}
            </Text>
          </Pressable>
        ) : (
          <PrimaryButton
            label={
              isLoading
                ? 'Mengambil Lokasi...'
                : location !== null
                  ? 'Ambil Ulang Lokasi'
                  : 'Ambil Lokasi Saya'
            }
            disabled={isLoading}
            onPress={fetchCurrentLocation}
            style={[styles.actionButton, isLoading && styles.actionButtonDisabled]}
          />
        )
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
    paddingTop: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    gap: spacing.xs,
  },
  embeddedHeaderRow: {
    marginBottom: 10,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: '#EDF4FC',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  titleTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  titleText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0B2039',
  },
  subtitleText: {
    fontSize: 11.5,
    color: '#53687E',
  },
  statusBadge: {
    backgroundColor: '#F5F7FA',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
    flexShrink: 0,
  },
  statusBadgeGranted: {
    backgroundColor: '#EAF6EE',
  },
  statusBadgeDenied: {
    backgroundColor: '#FEF2F2',
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#53687E',
  },
  statusBadgeTextGranted: {
    color: '#15803D',
  },
  statusBadgeTextDenied: {
    color: '#DC2626',
  },
  loadingContainer: {
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  loadingText: {
    fontSize: 12.5,
    color: '#53687E',
    textAlign: 'center',
  },
  errorContainer: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderRadius: 14,
    marginBottom: 4,
    gap: 4,
  },
  errorTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#DC2626',
  },
  errorMessage: {
    fontSize: 12,
    color: '#53687E',
    textAlign: 'center',
    lineHeight: 17,
    marginBottom: 4,
  },
  retryButton: {
    backgroundColor: '#0B2039',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  emptyStateBox: {
    backgroundColor: '#F5F7FA',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  emptyStateText: {
    fontSize: 12,
    color: '#53687E',
    lineHeight: 18,
    textAlign: 'center',
  },
  coordsWrapper: {
    marginBottom: 10,
    gap: 8,
  },
  coordsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  coordItem: {
    flex: 1,
    backgroundColor: '#F5F7FA',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  coordLabel: {
    fontSize: 11,
    color: '#53687E',
    fontWeight: '500',
    marginBottom: 2,
  },
  coordValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0B2039',
  },
  accuracyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F5F7FA',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  accuracyValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0B2039',
  },
  timestampCol: {
    alignItems: 'flex-end',
  },
  timestampText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#3878B8',
  },
  embeddedActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: '#EDF4FC',
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  embeddedActionText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0B2039',
  },
  actionButton: {
    minHeight: 44,
    paddingVertical: spacing.sm + 2,
  },
  actionButtonDisabled: {
    opacity: 0.6,
  },
});
