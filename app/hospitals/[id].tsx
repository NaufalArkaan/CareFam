import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  buildHospitalDirectionsUrl,
  calculateStraightLineDistanceKm,
  formatStraightLineDistance,
  getHospitalById,
} from '../../services/hospitalService';
import { finderColors, styles } from '../../styles/userHospitalFinder.styles';
import type { Hospital } from '../../types/admin';
import { triggerErrorHaptic, triggerLightImpact } from '../../utils/haptics';

export default function HospitalDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    id?: string;
    userLat?: string;
    userLon?: string;
  }>();
  const hospitalId = params.id ? String(params.id).trim() : '';

  const parsedUserLat = params.userLat ? Number(params.userLat) : NaN;
  const parsedUserLon = params.userLon ? Number(params.userLon) : NaN;
  const userCoords =
    Number.isFinite(parsedUserLat) && Number.isFinite(parsedUserLon)
      ? { latitude: parsedUserLat, longitude: parsedUserLon }
      : null;

  const [hospital, setHospital] = useState<Hospital | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    if (!hospitalId) {
      setIsLoading(false);
      return;
    }
    getHospitalById(hospitalId)
      .then((res) => {
        if (active) setHospital(res);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [hospitalId]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/hospital-finder');
    }
  };

  const handleOpenDirections = async () => {
    if (!hospital) return;
    const url = buildHospitalDirectionsUrl(hospital, userCoords);
    if (!url) {
      void triggerErrorHaptic();
      const msg = 'Alamat atau koordinat fasilitas belum tersedia.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Rute Tidak Tersedia', msg);
      return;
    }
    void triggerLightImpact();
    try {
      await Linking.openURL(url);
    } catch {
      const msg = 'Gagal membuka aplikasi peta perangkat.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Gagal Membuka Peta', msg);
    }
  };

  const straightLineDistance =
    hospital &&
    userCoords &&
    typeof hospital.latitude === 'number' &&
    typeof hospital.longitude === 'number'
      ? calculateStraightLineDistanceKm(
          userCoords.latitude,
          userCoords.longitude,
          hospital.latitude,
          hospital.longitude
        )
      : null;

  return (
    <View style={styles.container}>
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
          </View>

          <Text style={styles.headerTitle} numberOfLines={2}>
            {hospital ? hospital.name : 'Detail Fasilitas Kesehatan'}
          </Text>
          {hospital ? (
            <Text style={styles.headerSubtitle}>
              {hospital.facility_type}
              {hospital.city ? ` • ${hospital.city}` : ''}
            </Text>
          ) : null}
        </LinearGradient>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: Math.max(insets.bottom + 28, 36) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={finderColors.secondary} />
            <Text style={styles.stateSubtitle}>
              Memuat informasi fasilitas kesehatan...
            </Text>
          </View>
        ) : !hospital ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateTitle}>Fasilitas Tidak Ditemukan</Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => router.replace('/hospital-finder')}
            >
              <Text style={styles.primaryBtnText}>Kembali ke Daftar</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.detailCard}>
              <Text style={styles.detailSectionLabel}>Informasi Fasilitas</Text>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Kategori</Text>
                <Text style={styles.detailRowValue}>
                  {hospital.facility_type}
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Kota / Wilayah</Text>
                <Text style={styles.detailRowValue}>
                  {hospital.city || '-'}
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Alamat</Text>
                <Text style={styles.detailRowValue}>{hospital.address}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Telepon Resmi</Text>
                <Text style={styles.detailRowValue}>
                  {hospital.phone || 'Belum tercantum'}
                </Text>
              </View>
              <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                <Text style={styles.detailRowLabel}>Status</Text>
                <Text
                  style={[
                    styles.detailRowValue,
                    {
                      color: hospital.is_active
                        ? finderColors.success
                        : finderColors.danger,
                    },
                  ]}
                >
                  {hospital.is_active ? 'Aktif' : 'Nonaktif'}
                </Text>
              </View>
            </View>

            <View style={styles.detailCard}>
              <Text style={styles.detailSectionLabel}>Lokasi & Jarak</Text>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Koordinat Fasilitas</Text>
                <Text style={styles.detailRowValue}>
                  {typeof hospital.latitude === 'number' &&
                  typeof hospital.longitude === 'number'
                    ? `${hospital.latitude.toFixed(5)}, ${hospital.longitude.toFixed(5)}`
                    : 'Belum tersedia di database'}
                </Text>
              </View>
              <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                <Text style={styles.detailRowLabel}>Jarak Garis Lurus</Text>
                <Text style={styles.detailRowValue}>
                  {straightLineDistance !== null
                    ? `~${formatStraightLineDistance(straightLineDistance)}`
                    : 'Tidak dapat dihitung'}
                </Text>
              </View>

              <View style={styles.infoNoticeBanner}>
                <Ionicons
                  name="map-outline"
                  size={16}
                  color={finderColors.warning}
                />
                <Text style={styles.infoNoticeText}>
                  Jarak garis lurus dihitung langsung dari koordinat. Untuk jarak perjalanan jalan raya dan estimasi waktu tempuh, buka petunjuk arah di Maps.
                </Text>
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Buka Rute Perjalanan di Maps"
              style={styles.primaryBtn}
              onPress={() => {
                void handleOpenDirections();
              }}
            >
              <Ionicons name="navigate" size={17} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>
                Buka Rute Perjalanan (Maps)
              </Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}
