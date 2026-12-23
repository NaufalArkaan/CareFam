import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getFloatingNavBottomPadding } from '../../components/navigation/FloatingBottomNav';
import { useAuth } from '../../context/AuthContext';
import { deleteStoredFamilyMember } from '../../data/familyMembers';
import {
  deleteFamilyMember,
  getFamilyMembers,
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

export default function FamilyManagementScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const activeUserId = user?.id ?? '';

  const [members, setMembers] = useState<FamilyMember[]>([]);
  // null berarti pemantauan dinonaktifkan secara sadar (TIDAK auto-pilih anggota lain)
  const [monitoredMemberId, setMonitoredMemberId] = useState<string | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Anggota yang sedang dibuka Action Bottom Sheet-nya
  const [actionMember, setActionMember] = useState<FamilyMember | null>(null);

  const loadMembersFromDb = useCallback(
    async (refresh = false) => {
      if (refresh) setIsRefreshing(true);
      else setIsLoading(true);
      setLoadError(null);

      try {
        const [dbMembers, savedMonitoredId] = await Promise.all([
          getFamilyMembers(),
          activeUserId
            ? loadMonitoredFamilyMemberId(activeUserId)
            : Promise.resolve(null),
        ]);

        setMembers(dbMembers);

        if (dbMembers.length === 0) {
          setMonitoredMemberId(null);
        } else if (savedMonitoredId === null) {
          // Pemantauan dinonaktifkan oleh pengguna -> jangan otomatis memilih anggota lain
          setMonitoredMemberId(null);
        } else if (
          typeof savedMonitoredId === 'string' &&
          dbMembers.some((m) => m.id === savedMonitoredId)
        ) {
          setMonitoredMemberId(savedMonitoredId);
        } else if (savedMonitoredId === undefined) {
          // Inisialisasi pertama kali saja bila pengguna belum pernah mengatur
          const initialId = dbMembers[0].id;
          setMonitoredMemberId(initialId);
          if (activeUserId) {
            void saveMonitoredFamilyMemberId(activeUserId, initialId);
          }
        } else {
          // Anggota yang sebelumnya dipantau sudah dihapus -> kosongkan tanpa memilih anggota lain
          setMonitoredMemberId(null);
          if (activeUserId) {
            void saveMonitoredFamilyMemberId(activeUserId, null);
          }
        }
      } catch (err: unknown) {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data anggota keluarga dari Supabase.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [activeUserId]
  );

  useFocusEffect(
    useCallback(() => {
      void loadMembersFromDb(false);
    }, [loadMembersFromDb])
  );

  useEffect(() => {
    return subscribeMonitoredFamilyMember(() => {
      if (!activeUserId) return;
      void loadMonitoredFamilyMemberId(activeUserId).then((id) => {
        setMonitoredMemberId(typeof id === 'string' ? id : null);
      });
    });
  }, [activeUserId]);

  const monitoredMember = useMemo(
    () =>
      monitoredMemberId
        ? (members.find((m) => m.id === monitoredMemberId) ?? null)
        : null,
    [members, monitoredMemberId]
  );

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.relationship.toLowerCase().includes(q)
    );
  }, [members, searchQuery]);

  const handleToggleMonitoring = async (
    member: FamilyMember,
    enable: boolean
  ) => {
    void triggerSelectionHaptic();
    const nextId = enable ? member.id : null;
    setMonitoredMemberId(nextId);
    if (activeUserId) {
      await saveMonitoredFamilyMemberId(activeUserId, nextId);
    }
  };

  const handleAddMember = () => {
    void triggerLightImpact();
    router.push('/family/add');
  };

  const handleOpenDetail = (id: string) => {
    void triggerLightImpact();
    router.push(`/family/${id}`);
  };

  const handleEditMember = (member: FamilyMember) => {
    void triggerLightImpact();
    setActionMember(null);
    router.push(`/family/edit?id=${member.id}`);
  };

  const handleDeleteMember = (member: FamilyMember) => {
    setActionMember(null);

    const executeDelete = async () => {
      const backup = [...members];
      const wasMonitored = monitoredMemberId === member.id;
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      if (wasMonitored) {
        setMonitoredMemberId(null);
      }
      deleteStoredFamilyMember(member.id);

      try {
        await deleteFamilyMember(member.id);
        if (wasMonitored && activeUserId) {
          await saveMonitoredFamilyMemberId(activeUserId, null);
        }
        void triggerSuccessHaptic();
      } catch (err: unknown) {
        void triggerErrorHaptic();
        setMembers(backup);
        if (wasMonitored) {
          setMonitoredMemberId(member.id);
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat menghapus anggota keluarga.';
        if (Platform.OS === 'web') {
          window.alert(`Gagal menghapus: ${msg}`);
        } else {
          Alert.alert('Gagal Menghapus', msg);
        }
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

  return (
    <View style={styles.container}>
      {/* Header Soft Gradient Biru Muda & Bentuk Abstrak */}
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
            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle}>Keluarga Saya</Text>
              <Text style={styles.headerSubtitle}>
                {isLoading && members.length === 0
                  ? 'Memuat data keluarga...'
                  : `${members.length} anggota terdaftar`}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tambah anggota keluarga"
              onPress={handleAddMember}
              style={({ pressed }) => [
                styles.addCircleBtn,
                pressed && { opacity: 0.85 },
              ]}
            >
              <Ionicons name="add" size={22} color="#FFFFFF" />
            </Pressable>
          </View>

          {/* Compact Card Profil Dipantau dengan Toggle Interaktif / Empty State */}
          {members.length > 0 ? (
            monitoredMember ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Buka detail profil dipantau ${monitoredMember.name}`}
                onPress={() => handleOpenDetail(monitoredMember.id)}
                style={({ pressed }) => [
                  styles.monitoredCard,
                  pressed && { opacity: 0.92 },
                ]}
              >
                <View style={styles.monitoredLeft}>
                  <View style={styles.monitoredAvatar}>
                    <Text style={styles.monitoredAvatarText}>
                      {getMemberInitials(monitoredMember.name)}
                    </Text>
                  </View>

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.monitoredLabel}>Dipantau</Text>
                    <Text style={styles.monitoredName} numberOfLines={1}>
                      {monitoredMember.name}
                    </Text>
                    <Text style={styles.monitoredRelation} numberOfLines={1}>
                      {monitoredMember.relationship}
                    </Text>
                  </View>
                </View>

                <Switch
                  accessibilityLabel={`Nonaktifkan pemantauan ${monitoredMember.name}`}
                  value={true}
                  onValueChange={(val) => {
                    void handleToggleMonitoring(monitoredMember, val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                  thumbColor={familyColors.primary}
                />
              </Pressable>
            ) : (
              <View style={styles.monitoredEmptyCard}>
                <View style={styles.monitoredEmptyIcon}>
                  <Ionicons
                    name="eye-off-outline"
                    size={18}
                    color={familyColors.muted}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.monitoredName} numberOfLines={1}>
                    Tidak Ada Profil Dipantau
                  </Text>
                  <Text style={styles.monitoredRelation} numberOfLines={1}>
                    Aktifkan pemantauan melalui menu anggota di bawah
                  </Text>
                </View>
              </View>
            )
          ) : null}
        </LinearGradient>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getFloatingNavBottomPadding(insets.bottom) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void loadMembersFromDb(true);
            }}
            colors={[familyColors.secondary]}
            tintColor={familyColors.secondary}
          />
        }
      >
        {/* Search Bar Anggota Keluarga */}
        {members.length > 0 ? (
          <View style={styles.searchBar}>
            <Ionicons
              name="search-outline"
              size={18}
              color={familyColors.muted}
            />
            <TextInput
              style={styles.searchInput}
              placeholder="Cari nama atau hubungan keluarga..."
              placeholderTextColor="#8A9BB0"
              value={searchQuery}
              onChangeText={setSearchQuery}
              returnKeyType="search"
            />
            {searchQuery.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hapus pencarian"
                hitSlop={8}
                onPress={() => setSearchQuery('')}
              >
                <Ionicons
                  name="close-circle"
                  size={18}
                  color={familyColors.muted}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Daftar Anggota Keluarga Ringkas */}
        {isLoading && members.length === 0 ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="small" color={familyColors.secondary} />
            <Text style={styles.stateDesc}>
              Memuat profil keluarga dari Supabase...
            </Text>
          </View>
        ) : loadError ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconWrap}>
              <Ionicons
                name="cloud-offline-outline"
                size={24}
                color={familyColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Gagal Memuat Data Keluarga</Text>
            <Text style={styles.stateDesc}>{loadError}</Text>
            <Pressable
              style={styles.primaryCtaBtn}
              onPress={() => {
                void loadMembersFromDb(true);
              }}
            >
              <Text style={styles.primaryCtaText}>Coba Lagi</Text>
            </Pressable>
          </View>
        ) : members.length === 0 ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconWrap}>
              <Ionicons
                name="people-outline"
                size={26}
                color={familyColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Belum Ada Anggota Keluarga</Text>
            <Text style={styles.stateDesc}>
              Tambahkan profil anggota keluarga untuk memantau jadwal kesehatan,
              rekam medis, dan kontak darurat.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tambah anggota keluarga pertama"
              style={styles.primaryCtaBtn}
              onPress={handleAddMember}
            >
              <Ionicons name="add" size={18} color="#FFFFFF" />
              <Text style={styles.primaryCtaText}>Tambah Anggota</Text>
            </Pressable>
          </View>
        ) : filteredMembers.length === 0 ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconWrap}>
              <Ionicons
                name="search-outline"
                size={24}
                color={familyColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Anggota Tidak Ditemukan</Text>
            <Text style={styles.stateDesc}>
              Tidak ada anggota keluarga yang cocok dengan kata kunci &quot;
              {searchQuery.trim()}&quot;.
            </Text>
          </View>
        ) : (
          <View style={styles.listGroup}>
            {filteredMembers.map((member) => {
              const isMonitored = member.id === monitoredMemberId;
              return (
                <Pressable
                  key={member.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Lihat detail profil ${member.name}`}
                  onPress={() => handleOpenDetail(member.id)}
                  style={({ pressed }) => [
                    styles.memberRowCard,
                    isMonitored && styles.memberRowCardMonitored,
                    pressed && { opacity: 0.9 },
                  ]}
                >
                  <View style={styles.memberRowLeft}>
                    <View
                      style={[
                        styles.memberAvatar,
                        isMonitored && styles.memberAvatarMonitored,
                      ]}
                    >
                      <Text
                        style={[
                          styles.memberAvatarText,
                          isMonitored && styles.memberAvatarTextMonitored,
                        ]}
                      >
                        {getMemberInitials(member.name)}
                      </Text>
                    </View>

                    <View style={styles.memberInfoCol}>
                      <View style={styles.memberNameRow}>
                        <Text style={styles.memberNameText} numberOfLines={1}>
                          {member.name}
                        </Text>
                        <View
                          style={
                            isMonitored
                              ? styles.monitoredStatusBadge
                              : styles.notMonitoredPill
                          }
                        >
                          <Text
                            style={
                              isMonitored
                                ? styles.monitoredStatusBadgeText
                                : styles.notMonitoredPillText
                            }
                          >
                            {isMonitored ? 'Dipantau' : 'Tidak Dipantau'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.memberRelationText} numberOfLines={1}>
                        {member.relationship}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Menu tindakan untuk ${member.name}`}
                    hitSlop={6}
                    onPress={(e) => {
                      e.stopPropagation();
                      void triggerSelectionHaptic();
                      setActionMember(member);
                    }}
                    style={styles.moreActionBtn}
                  >
                    <Ionicons
                      name="ellipsis-horizontal"
                      size={18}
                      color={familyColors.primary}
                    />
                  </Pressable>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Action Bottom Sheet Anggota Keluarga (Clean & Compact) */}
      <Modal
        visible={actionMember !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setActionMember(null)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setActionMember(null)}
        >
          {actionMember ? (
            <Pressable
              style={[
                styles.sheetContainer,
                { paddingBottom: Math.max(insets.bottom + 18, 24) },
              ]}
              onPress={(e) => e.stopPropagation()}
            >
              <View style={styles.sheetHandle} />

              <View style={styles.sheetMemberHeader}>
                <View
                  style={[
                    styles.memberAvatar,
                    actionMember.id === monitoredMemberId &&
                      styles.memberAvatarMonitored,
                  ]}
                >
                  <Text
                    style={[
                      styles.memberAvatarText,
                      actionMember.id === monitoredMemberId &&
                        styles.memberAvatarTextMonitored,
                    ]}
                  >
                    {getMemberInitials(actionMember.name)}
                  </Text>
                </View>

                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.memberNameText} numberOfLines={1}>
                    {actionMember.name}
                  </Text>
                  <Text style={styles.memberRelationText} numberOfLines={1}>
                    {actionMember.relationship}
                  </Text>
                </View>

                <Pressable hitSlop={8} onPress={() => setActionMember(null)}>
                  <Ionicons
                    name="close"
                    size={22}
                    color={familyColors.primary}
                  />
                </Pressable>
              </View>

              <View style={styles.sheetActionList}>
                {/* 1. Toggle Pemantauan Kesehatan */}
                <View style={styles.sheetToggleRow}>
                  <View style={styles.sheetToggleLeft}>
                    <View style={styles.sheetActionIconWrap}>
                      <Ionicons
                        name={
                          actionMember.id === monitoredMemberId
                            ? 'eye-outline'
                            : 'eye-off-outline'
                        }
                        size={18}
                        color={familyColors.secondary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.sheetActionTitle}>
                        Pemantauan Kesehatan
                      </Text>
                      <Text style={styles.sheetActionSub}>
                        {actionMember.id === monitoredMemberId
                          ? 'Status: Dipantau sebagai profil utama'
                          : 'Status: Tidak Dipantau'}
                      </Text>
                    </View>
                  </View>

                  <Switch
                    accessibilityLabel={`Toggle pemantauan kesehatan ${actionMember.name}`}
                    value={actionMember.id === monitoredMemberId}
                    onValueChange={(val) => {
                      void handleToggleMonitoring(actionMember, val);
                    }}
                    trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                    thumbColor={
                      actionMember.id === monitoredMemberId
                        ? familyColors.primary
                        : '#F8FAFC'
                    }
                  />
                </View>

                {/* 2. Edit Profil */}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleEditMember(actionMember)}
                  style={styles.sheetActionRow}
                >
                  <View style={styles.sheetActionIconWrap}>
                    <Ionicons
                      name="create-outline"
                      size={18}
                      color={familyColors.primary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sheetActionTitle}>Edit Profil</Text>
                    <Text style={styles.sheetActionSub}>
                      Perbarui informasi profil dan kontak darurat
                    </Text>
                  </View>
                </Pressable>

                {/* 3. Hapus Anggota */}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleDeleteMember(actionMember)}
                  style={[styles.sheetActionRow, styles.sheetActionRowDanger]}
                >
                  <View
                    style={[
                      styles.sheetActionIconWrap,
                      styles.sheetActionIconWrapDanger,
                    ]}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={18}
                      color={familyColors.danger}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.sheetActionTitle,
                        styles.sheetActionTitleDanger,
                      ]}
                    >
                      Hapus Anggota
                    </Text>
                    <Text style={styles.sheetActionSub}>
                      Hapus anggota ini dari daftar keluarga
                    </Text>
                  </View>
                </Pressable>
              </View>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}
