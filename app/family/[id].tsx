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
  canEditFamilyMember,
  canRemoveFamilyMember,
  FamilyGroupSummary,
  getFamilyMemberDetail,
  getMyFamilyGroups,
  leaveFamilyGroup,
  loadMonitoredFamilyMemberId,
  removeFamilyMemberFromGroup,
  resolveEffectiveMemberRole,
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

function formatIndonesianBirthDate(raw?: string | null): string {
  if (!raw || !raw.trim()) return 'Belum diisi';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return raw;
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
  const [familyGroups, setFamilyGroups] = useState<FamilyGroupSummary[]>([]);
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
      getMyFamilyGroups(),
    ])
      .then(([dbMember, savedMonitoredId, groups]) => {
        if (!isMounted) return;
        setMember(dbMember);
        setFamilyGroups(groups);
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
  const effectiveRole = member
    ? resolveEffectiveMemberRole(member, familyGroups)
    : 'member';
  const canEdit = Boolean(
    member && canEditFamilyMember(member, activeUserId, familyGroups)
  );
  const canRemove = Boolean(
    member && canRemoveFamilyMember(member, activeUserId, familyGroups)
  );
  const isSelfRegularMember = Boolean(
    member &&
      member.userId &&
      member.userId === activeUserId &&
      effectiveRole === 'member' &&
      member.familyId
  );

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

  const handleRemoveOrDelete = () => {
    if (!member || isDeleting || !canRemove) return;
    const isLinked = Boolean(member.userId);
    const title = isLinked ? 'Keluarkan dari Grup' : 'Hapus Anggota Keluarga';
    const message = isLinked
      ? `Keluarkan "${member.name}" dari grup keluarga? Akun CareFam dan nomor teleponnya tetap aman, tetapi tidak lagi terhubung ke grup ini.`
      : `Apakah Anda yakin ingin menghapus "${member.name}"? Tindakan ini tidak dapat dibatalkan.`;

    const executeRemove = async () => {
      setIsDeleting(true);
      try {
        deleteStoredFamilyMember(member.id);
        await removeFamilyMemberFromGroup(member.id);
        void triggerSuccessHaptic();
        router.replace('/family');
      } catch (err: unknown) {
        void triggerErrorHaptic();
        const msg =
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat mengeluarkan anggota keluarga.';
        if (Platform.OS === 'web') {
          window.alert(`Gagal: ${msg}`);
        } else {
          Alert.alert('Gagal', msg);
        }
      } finally {
        setIsDeleting(false);
      }
    };

    if (Platform.OS === 'web') {
      const ok =
        typeof window !== 'undefined' ? window.confirm(message) : true;
      if (ok) void executeRemove();
      return;
    }

    Alert.alert(title, message, [
      { text: 'Batal', style: 'cancel' },
      {
        text: isLinked ? 'Keluarkan' : 'Hapus',
        style: 'destructive',
        onPress: () => {
          void executeRemove();
        },
      },
    ]);
  };

  const handleLeaveGroupSelf = () => {
    if (!member?.familyId || isDeleting || !isSelfRegularMember) return;
    const message =
      'Keluar dari grup keluarga ini? Anda tidak akan lagi menerima notifikasi SOS dari grup ini.';

    const executeLeave = async () => {
      setIsDeleting(true);
      try {
        await leaveFamilyGroup(member.familyId!);
        void triggerSuccessHaptic();
        router.replace('/family');
      } catch (err: unknown) {
        void triggerErrorHaptic();
        const msg =
          err instanceof Error
            ? err.message
            : 'Gagal keluar dari grup keluarga.';
        if (Platform.OS === 'web') window.alert(msg);
        else Alert.alert('Gagal', msg);
      } finally {
        setIsDeleting(false);
      }
    };

    if (Platform.OS === 'web') {
      const ok =
        typeof window !== 'undefined' ? window.confirm(message) : true;
      if (ok) void executeLeave();
      return;
    }

    Alert.alert('Keluar dari Grup', message, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Keluar',
        style: 'destructive',
        onPress: () => {
          void executeLeave();
        },
      },
    ]);
  };

  const infoRows: Array<{
    key: string;
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    value: string;
  }> = member
    ? [
        {
          key: 'accessRole',
          icon: 'shield-checkmark-outline',
          label: 'Peran Akses',
          value: member.userId
            ? effectiveRole === 'owner'
              ? 'Pemilik Grup'
              : 'Anggota Grup'
            : 'Profil Tanpa Akun',
        },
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

            {/* Aksi Edit & Pengelolaan Keanggotaan sesuai Hak Akses */}
            {canEdit || canRemove || isSelfRegularMember ? (
              <View style={styles.detailActionsRow}>
                {canEdit ? (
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
                ) : null}

                {canRemove ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      member.userId
                        ? 'Keluarkan anggota dari grup'
                        : 'Hapus anggota keluarga'
                    }
                    disabled={isDeleting}
                    onPress={handleRemoveOrDelete}
                    style={({ pressed }) => [
                      styles.detailDeleteBtn,
                      (pressed || isDeleting) && { opacity: 0.75 },
                    ]}
                  >
                    {isDeleting ? (
                      <ActivityIndicator
                        size="small"
                        color={familyColors.danger}
                      />
                    ) : (
                      <>
                        <Ionicons
                          name={
                            member.userId ? 'exit-outline' : 'trash-outline'
                          }
                          size={17}
                          color={familyColors.danger}
                        />
                        <Text style={styles.detailDeleteBtnText}>
                          {member.userId ? 'Keluarkan' : 'Hapus'}
                        </Text>
                      </>
                    )}
                  </Pressable>
                ) : isSelfRegularMember ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Keluar dari grup keluarga"
                    disabled={isDeleting}
                    onPress={handleLeaveGroupSelf}
                    style={({ pressed }) => [
                      styles.detailDeleteBtn,
                      (pressed || isDeleting) && { opacity: 0.75 },
                    ]}
                  >
                    {isDeleting ? (
                      <ActivityIndicator
                        size="small"
                        color={familyColors.danger}
                      />
                    ) : (
                      <>
                        <Ionicons
                          name="exit-outline"
                          size={17}
                          color={familyColors.danger}
                        />
                        <Text style={styles.detailDeleteBtnText}>
                          Keluar Grup
                        </Text>
                      </>
                    )}
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}
