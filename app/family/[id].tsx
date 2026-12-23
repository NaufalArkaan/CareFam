import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../context/AuthContext';
import { deleteStoredFamilyMember } from '../../data/familyMembers';
import {
  deleteFamilyMember,
  getFamilyMemberDetail,
  loadMonitoredFamilyMemberId,
  saveMonitoredFamilyMemberId,
  subscribeMonitoredFamilyMember,
} from '../../services/familyService';
import { familyColors, styles } from '../../styles/family.styles';
import type { FamilyMember } from '../../types';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from '../../utils/haptics';

function getMemberInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatIndonesianBirthDate(raw: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return raw || 'Belum diisi';
  const year = Number.parseInt(match[1], 10);
  const monthIdx = Number.parseInt(match[2], 10) - 1;
  const day = Number.parseInt(match[3], 10);
  const months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ];
  return `${day} ${months[monthIdx] ?? ''} ${year}`;
}

export default function FamilyMemberDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const activeUserId = user?.id ?? '';
  const { id } = useLocalSearchParams<{ id: string }>();

  const [member, setMember] = useState<FamilyMember | null>(null);
  const [monitoredMemberId, setMonitoredMemberId] = useState<string | null>(
    null
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    if (!id) {
      setIsLoading(false);
      return;
    }

    Promise.all([
      getFamilyMemberDetail(id),
      activeUserId
        ? loadMonitoredFamilyMemberId(activeUserId)
        : Promise.resolve(null),
    ])
      .then(([dbMember, savedMonitoredId]) => {
        if (!isMounted) return;
        setMember(dbMember);
        setMonitoredMemberId(
          typeof savedMonitoredId === 'string' ? savedMonitoredId : null
        );
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [id, activeUserId]);

  useEffect(() => {
    return subscribeMonitoredFamilyMember(() => {
      if (!activeUserId) return;
      void loadMonitoredFamilyMemberId(activeUserId).then((savedId) => {
        setMonitoredMemberId(typeof savedId === 'string' ? savedId : null);
      });
    });
  }, [activeUserId]);

  const isMonitored = Boolean(member && monitoredMemberId === member.id);

  const handleToggleMonitoring = async (enable: boolean) => {
    if (!member || !activeUserId) return;
    void triggerSelectionHaptic();
    const nextId = enable ? member.id : null;
    setMonitoredMemberId(nextId);
    await saveMonitoredFamilyMemberId(activeUserId, nextId);
  };

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/family');
    }
  };

  const handleDelete = () => {
    if (!member || isDeleting) return;

    const executeDelete = async () => {
      setIsDeleting(true);
      try {
        deleteStoredFamilyMember(member.id);
        await deleteFamilyMember(member.id);
        void triggerSuccessHaptic();
        router.replace('/family');
      } catch (err: unknown) {
        void triggerErrorHaptic();
        const msg =
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat menghapus anggota keluarga.';
        if (Platform.OS === 'web') {
          window.alert(`Gagal menghapus: ${msg}`);
        } else {
          Alert.alert('Gagal Menghapus', msg);
        }
      } finally {
        setIsDeleting(false);
      }
    };

    if (Platform.OS === 'web') {
      const ok =
        typeof window !== 'undefined'
          ? window.confirm(
              `Apakah Anda yakin ingin menghapus "${member.name}" dari daftar keluarga?`
            )
          : true;
      if (ok) void executeDelete();
      return;
    }

    Alert.alert(
      'Hapus Anggota Keluarga',
      `Apakah Anda yakin ingin menghapus "${member.name}"? Tindakan ini tidak dapat dibatalkan.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: () => {
            void executeDelete();
          },
        },
      ]
    );
  };

  const infoRows: Array<{
    key: string;
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    value: string;
  }> = member
    ? [
        {
          key: 'birthDate',
          icon: 'calendar-outline',
          label: 'Tanggal Lahir',
          value: formatIndonesianBirthDate(member.birthDate),
        },
        {
          key: 'emergencyContact',
          icon: 'call-outline',
          label: 'Kontak Darurat',
          value: member.emergencyContact?.trim() || 'Belum diisi',
        },
        ...(member.gender
          ? [
              {
                key: 'gender',
                icon: 'person-outline' as const,
                label: 'Jenis Kelamin',
                value:
                  member.gender === 'male'
                    ? 'Laki-laki'
                    : member.gender === 'female'
                      ? 'Perempuan'
                      : member.gender,
              },
            ]
          : []),
        ...(member.bloodType
          ? [
              {
                key: 'bloodType',
                icon: 'water-outline' as const,
                label: 'Golongan Darah',
                value: member.bloodType,
              },
            ]
          : []),
        ...(member.allergies
          ? [
              {
                key: 'allergies',
                icon: 'alert-circle-outline' as const,
                label: 'Riwayat Alergi',
                value: member.allergies,
              },
            ]
          : []),
      ]
    : [];

  return (
    <View style={styles.container}>
      {/* Header Soft Gradient dengan Tombol Kembali (Halaman Detail) */}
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
            <View style={styles.headerLeftRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kembali ke Keluarga Saya"
                onPress={handleBack}
                style={styles.backIconBtn}
              >
                <Ionicons
                  name="chevron-back"
                  size={20}
                  color={familyColors.primary}
                />
              </Pressable>

              <View style={styles.headerTitleWrap}>
                <Text style={styles.headerTitle}>Detail Profil</Text>
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  {member ? member.name : 'Informasi anggota keluarga'}
                </Text>
              </View>
            </View>
          </View>
        </LinearGradient>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 28, 36) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="small" color={familyColors.secondary} />
            <Text style={styles.stateDesc}>Memuat profil anggota...</Text>
          </View>
        ) : !member ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconWrap}>
              <Ionicons
                name="person-remove-outline"
                size={24}
                color={familyColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Anggota Tidak Ditemukan</Text>
            <Text style={styles.stateDesc}>
              Data anggota keluarga tersebut tidak ditemukan di database.
            </Text>
            <Pressable style={styles.primaryCtaBtn} onPress={handleBack}>
              <Text style={styles.primaryCtaText}>Kembali ke Keluarga</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Hero Identitas Anggota */}
            <View style={styles.detailHeroCard}>
              <View style={styles.detailAvatarLarge}>
                <Text style={styles.detailAvatarLargeText}>
                  {getMemberInitials(member.name)}
                </Text>
              </View>
              <Text style={styles.detailHeroName}>{member.name}</Text>
              <View style={styles.detailRelationPill}>
                <Text style={styles.detailRelationPillText}>
                  {member.relationship}
                </Text>
              </View>
            </View>

            {/* Toggle Pemantauan Kesehatan (Tersinkronisasi) */}
            <View style={styles.sheetToggleRow}>
              <View style={styles.sheetToggleLeft}>
                <View style={styles.infoRowIconBox}>
                  <Ionicons
                    name={isMonitored ? 'eye-outline' : 'eye-off-outline'}
                    size={16}
                    color={familyColors.secondary}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sheetActionTitle}>
                    Pemantauan Kesehatan
                  </Text>
                  <Text style={styles.sheetActionSub}>
                    {isMonitored ? 'Status: Dipantau' : 'Status: Tidak Dipantau'}
                  </Text>
                </View>
              </View>
              <Switch
                accessibilityLabel={`Toggle pemantauan ${member.name}`}
                value={isMonitored}
                onValueChange={(val) => {
                  void handleToggleMonitoring(val);
                }}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={isMonitored ? familyColors.primary : '#F8FAFC'}
              />
            </View>

            {/* Informasi Lengkap (Tanggal Lahir, Kontak Darurat, Medis) */}
            <View style={styles.infoInsetCard}>
              {infoRows.map((row, idx) => (
                <View
                  key={row.key}
                  style={[
                    styles.infoRow,
                    idx === infoRows.length - 1 && styles.infoRowLast,
                  ]}
                >
                  <View style={styles.infoRowLeft}>
                    <View style={styles.infoRowIconBox}>
                      <Ionicons
                        name={row.icon}
                        size={16}
                        color={familyColors.secondary}
                      />
                    </View>
                    <Text style={styles.infoRowLabel}>{row.label}</Text>
                  </View>
                  <Text style={styles.infoRowValue}>{row.value}</Text>
                </View>
              ))}
            </View>

            {/* Aksi Edit & Hapus */}
            <View style={styles.detailActionsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Edit profil anggota"
                onPress={() => {
                  void triggerLightImpact();
                  router.push(`/family/edit?id=${member.id}`);
                }}
                style={({ pressed }) => [
                  styles.detailEditBtn,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Ionicons name="create-outline" size={17} color="#FFFFFF" />
                <Text style={styles.detailEditBtnText}>Edit Profil</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hapus anggota keluarga"
                disabled={isDeleting}
                onPress={handleDelete}
                style={({ pressed }) => [
                  styles.detailDeleteBtn,
                  (pressed || isDeleting) && { opacity: 0.75 },
                ]}
              >
                {isDeleting ? (
                  <ActivityIndicator size="small" color={familyColors.danger} />
                ) : (
                  <>
                    <Ionicons
                      name="trash-outline"
                      size={17}
                      color={familyColors.danger}
                    />
                    <Text style={styles.detailDeleteBtnText}>Hapus</Text>
                  </>
                )}
              </Pressable>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}
