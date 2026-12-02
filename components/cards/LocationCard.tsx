// RUBRIK: Modul 5 — Native Device Access: Expo Location / GPS (Naufal)

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import { colors, radius, spacing, typography } from '../../constants/theme';
import {
  getPermissionStatusLabel,
  useCurrentLocation,
} from '../../hooks/useCurrentLocation';
import { PrimaryButton } from '../common/PrimaryButton';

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
 * - State loading, error, tombol Ambil Lokasi Saya, Ambil Ulang, dan Coba Lagi
 */
export const LocationCard: React.FC = () => {
  const {
    location,
    permissionStatus,
    isLoading,
    errorMessage,
    fetchCurrentLocation,
  } = useCurrentLocation();

  const statusLabel = getPermissionStatusLabel(permissionStatus);
  const isGranted = permissionStatus === Location.PermissionStatus.GRANTED;
  const isDenied = permissionStatus === Location.PermissionStatus.DENIED;

  return (
    <View style={styles.cardContainer}>
      {/* Header Kartu Lokasi */}
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Text style={styles.pinIcon}>📍</Text>
          <View>
            <Text style={styles.titleText}>Lokasi Saya (GPS)</Text>
            <Text style={styles.subtitleText}>Akses lokasi foreground manual</Text>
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
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={styles.loadingText}>
            Meminta izin dan mengambil koordinat GPS...
          </Text>
        </View>
      ) : null}

      {/* State 2: ERROR / PERMISSION DITOLAK */}
      {!isLoading && errorMessage ? (
        <View style={styles.errorContainer}>
          <Text style={styles.errorIcon}>⚠️</Text>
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
            izin lokasi foreground dan melihat posisi perangkat Anda saat ini.
          </Text>
        </View>
      ) : null}

      {/* State 4: SUCCESS — LOKASI TERSEDIA */}
      {!isLoading && !errorMessage && location !== null ? (
        <View style={styles.coordsWrapper}>
          <View style={styles.coordsGrid}>
            <View style={styles.coordItem}>
              <Text style={styles.coordLabel}>Latitude</Text>
              <Text style={styles.coordValue}>
                {location.coords.latitude.toFixed(6)}
              </Text>
            </View>

            <View style={styles.coordItem}>
              <Text style={styles.coordLabel}>Longitude</Text>
              <Text style={styles.coordValue}>
                {location.coords.longitude.toFixed(6)}
              </Text>
            </View>
          </View>

          <View style={styles.accuracyRow}>
            <View>
              <Text style={styles.coordLabel}>Akurasi (Accuracy)</Text>
              <Text style={styles.accuracyValue}>
                {location.coords.accuracy !== null
                  ? `±${Math.round(location.coords.accuracy)} meter`
                  : 'Tidak tersedia'}
              </Text>
            </View>
            <Text style={styles.timestampText}>
              Diperbarui {formatLocationTimestamp(location.timestamp)}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Tombol Aksi Utama (Manual Trigger, Non-Polling) */}
      {!errorMessage || isLoading ? (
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
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: spacing.xs,
    gap: spacing.xs,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  pinIcon: {
    fontSize: 20,
    marginRight: spacing.xs,
  },
  titleText: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  subtitleText: {
    fontSize: typography.caption - 2,
    color: colors.muted,
  },
  statusBadge: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  statusBadgeGranted: {
    backgroundColor: '#EAF6EE',
    borderColor: '#B7E1C4',
  },
  statusBadgeDenied: {
    backgroundColor: '#FDF2F2',
    borderColor: '#F5C6CB',
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
  },
  statusBadgeTextGranted: {
    color: '#1E7E34',
  },
  statusBadgeTextDenied: {
    color: '#C62828',
  },
  loadingContainer: {
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: spacing.sm,
    fontSize: typography.caption,
    color: colors.muted,
    textAlign: 'center',
  },
  errorContainer: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    backgroundColor: '#FDF2F2',
    borderRadius: radius.sm,
    marginBottom: spacing.sm,
  },
  errorIcon: {
    fontSize: 22,
    marginBottom: spacing.xs,
  },
  errorTitle: {
    fontSize: typography.caption + 1,
    fontWeight: '700',
    color: '#C62828',
    marginBottom: 4,
  },
  errorMessage: {
    fontSize: typography.caption - 1,
    color: colors.text,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: spacing.sm,
  },
  retryButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.sm,
  },
  retryButtonText: {
    color: colors.surface,
    fontSize: typography.caption,
    fontWeight: '600',
  },
  emptyStateBox: {
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  emptyStateText: {
    fontSize: typography.caption - 1,
    color: colors.muted,
    lineHeight: 19,
    textAlign: 'center',
  },
  coordsWrapper: {
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  coordsGrid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  coordItem: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: spacing.sm,
  },
  coordLabel: {
    fontSize: 12,
    color: colors.muted,
    marginBottom: 2,
  },
  coordValue: {
    fontSize: typography.body - 1,
    fontWeight: '700',
    color: colors.primary,
  },
  accuracyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: spacing.sm,
  },
  accuracyValue: {
    fontSize: typography.caption,
    fontWeight: '700',
    color: colors.text,
  },
  timestampText: {
    fontSize: 11,
    color: colors.muted,
  },
  actionButton: {
    minHeight: 44,
    paddingVertical: spacing.sm + 2,
  },
  actionButtonDisabled: {
    opacity: 0.65,
  },
});
