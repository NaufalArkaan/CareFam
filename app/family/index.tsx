import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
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
  buildFamilyInviteLink,
  cancelFamilyInvitation,
  canEditFamilyMember,
  canRemoveFamilyMember,
  createFamilyInvitation,
  FamilyGroupSummary,
  FamilyInvitationDisplayStatus,
  FamilyInvitationItem,
  FamilyInvitationPreview,
  getFamilyMembers,
  getMyFamilyGroups,
  getOutgoingFamilyInvitations,
  getPendingIncomingFamilyInvitations,
  isFamilyOwnerInGroups,
  leaveFamilyGroup,
  loadMonitoredFamilyMemberId,
  previewFamilyInvitationByCode,
  removeFamilyMemberFromGroup,
  resolveEffectiveMemberRole,
  respondToFamilyInvitation,
  saveMonitoredFamilyMemberId,
  subscribeMonitoredFamilyMember,
  transferFamilyOwnership,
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

function extractInviteCodeFromInput(raw: string): string {
  const trimmed = raw.trim();
  const match = /CF-[A-Z0-9]{4,12}/i.exec(trimmed);
  return match ? match[0].toUpperCase() : trimmed.toUpperCase();
}

function getInviteStatusMeta(status: FamilyInvitationDisplayStatus) {
  switch (status) {
    case 'accepted':
      return {
        label: 'Diterima',
        pillStyle: styles.inviteStatusAccepted,
        textStyle: styles.inviteStatusAcceptedText,
      };
    case 'expired':
      return {
        label: 'Kedaluwarsa',
        pillStyle: styles.inviteStatusExpired,
        textStyle: styles.inviteStatusExpiredText,
      };
    default:
      return {
        label: 'Menunggu',
        pillStyle: styles.inviteStatusPending,
        textStyle: styles.inviteStatusPendingText,
      };
  }
}

export default function FamilyManagementScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const activeUserId = user?.id ?? '';
  const { inviteCode: inviteCodeParam } = useLocalSearchParams<{
    inviteCode?: string;
  }>();

  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [familyGroups, setFamilyGroups] = useState<FamilyGroupSummary[]>([]);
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

  // Grup Keluarga Bottom Sheet (2 Tab: Undang & Gabung)
  const [incomingInvites, setIncomingInvites] = useState<
    FamilyInvitationItem[]
  >([]);
  const [outgoingInvites, setOutgoingInvites] = useState<
    FamilyInvitationItem[]
  >([]);
  const [isGroupModalOpen, setIsGroupModalOpen] = useState<boolean>(false);
  const [groupTab, setGroupTab] = useState<'invite' | 'join'>('invite');
  const [inviteEmail, setInviteEmail] = useState<string>('');
  const [inviteRelationship, setInviteRelationship] =
    useState<string>('Keluarga');
  const [linkTargetMemberId, setLinkTargetMemberId] = useState<string | null>(
    null
  );
  const [joinCodeInput, setJoinCodeInput] = useState<string>('');
  const [joinPreview, setJoinPreview] =
    useState<FamilyInvitationPreview | null>(null);
  const [canDirectJoinFallback, setCanDirectJoinFallback] =
    useState<boolean>(false);
  const [groupFeedback, setGroupFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [isGroupBusy, setIsGroupBusy] = useState<boolean>(false);
  const [cancellingInviteId, setCancellingInviteId] = useState<string | null>(
    null
  );
  const [isTransferPanelOpen, setIsTransferPanelOpen] =
    useState<boolean>(false);

  const primaryGroup = familyGroups[0] ?? null;
  const isPrimaryGroupRegularMember = Boolean(
    primaryGroup && !primaryGroup.isOwner
  );
  const myOwnMember = useMemo(
    () =>
      activeUserId
        ? (members.find((m) => m.userId === activeUserId) ?? null)
        : null,
    [members, activeUserId]
  );
  const unlinkedDependents = useMemo(
    () => members.filter((m) => !m.userId),
    [members]
  );
  const transferCandidates = useMemo(
    () =>
      primaryGroup
        ? members.filter(
            (m) =>
              m.familyId === primaryGroup.id &&
              Boolean(m.userId) &&
              m.userId !== activeUserId
          )
        : [],
    [members, primaryGroup, activeUserId]
  );

  const loadMembersFromDb = useCallback(
    async (refresh = false) => {
      if (refresh) setIsRefreshing(true);
      else setIsLoading(true);
      setLoadError(null);

      try {
        const [dbMembers, savedMonitoredId, incoming, outgoing, groups] =
          await Promise.all([
            getFamilyMembers(),
            activeUserId
              ? loadMonitoredFamilyMemberId(activeUserId)
              : Promise.resolve(null),
            getPendingIncomingFamilyInvitations(),
            getOutgoingFamilyInvitations(),
            getMyFamilyGroups(),
          ]);

        setMembers(dbMembers);
        setIncomingInvites(incoming);
        setOutgoingInvites(outgoing);
        setFamilyGroups(groups);

        if (dbMembers.length === 0) {
          setMonitoredMemberId(null);
        } else if (savedMonitoredId === null) {
          setMonitoredMemberId(null);
        } else if (
          typeof savedMonitoredId === 'string' &&
          dbMembers.some((m) => m.id === savedMonitoredId)
        ) {
          setMonitoredMemberId(savedMonitoredId);
        } else if (savedMonitoredId === undefined) {
          const initialId = dbMembers[0].id;
          setMonitoredMemberId(initialId);
          if (activeUserId) {
            void saveMonitoredFamilyMemberId(activeUserId, initialId);
          }
        } else {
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

  const runPreviewCode = useCallback(async (rawCode: string) => {
    const cleanCode = extractInviteCodeFromInput(rawCode);
    if (!cleanCode) {
      setGroupFeedback({
        type: 'error',
        text: 'Masukkan kode undangan yang valid (contoh: CF-A1B2C3).',
      });
      return;
    }

    setGroupFeedback(null);
    setJoinPreview(null);
    setCanDirectJoinFallback(false);
    setIsGroupBusy(true);

    try {
      const preview = await previewFamilyInvitationByCode(cleanCode);
      void triggerSelectionHaptic();
      setJoinPreview(preview);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Kode undangan tidak valid atau sudah kedaluwarsa.';
      if (msg.toLowerCase().includes('migration 17')) {
        setCanDirectJoinFallback(true);
        setGroupFeedback({
          type: 'error',
          text: 'Pratinjau belum aktif di database. Tekan Gabung Keluarga sekali lagi untuk langsung bergabung.',
        });
      } else {
        void triggerErrorHaptic();
        setGroupFeedback({ type: 'error', text: msg });
      }
    } finally {
      setIsGroupBusy(false);
    }
  }, []);

  // Jika pengguna membuka tautan undangan carefam://family?inviteCode=CF-XXXXXX
  useEffect(() => {
    if (typeof inviteCodeParam === 'string' && inviteCodeParam.trim()) {
      const normalized = extractInviteCodeFromInput(inviteCodeParam);
      setJoinCodeInput(normalized);
      setGroupTab('join');
      setGroupFeedback(null);
      setJoinPreview(null);
      setIsGroupModalOpen(true);
      void runPreviewCode(normalized);
    }
  }, [inviteCodeParam, runPreviewCode]);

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

  const handleOpenGroupSheet = (
    initialTab: 'invite' | 'join' = 'invite',
    targetMember: FamilyMember | null = null
  ) => {
    void triggerLightImpact();
    setActionMember(null);
    setGroupFeedback(null);
    setJoinPreview(null);
    setCanDirectJoinFallback(false);
    setIsTransferPanelOpen(false);
    setGroupTab(initialTab);
    setLinkTargetMemberId(targetMember ? targetMember.id : null);
    setInviteRelationship(targetMember ? targetMember.relationship : 'Keluarga');
    setInviteEmail('');
    setIsGroupModalOpen(true);
  };

  const handleCloseGroupSheet = () => {
    setIsGroupModalOpen(false);
    setGroupFeedback(null);
    setJoinPreview(null);
    setCanDirectJoinFallback(false);
    setIsTransferPanelOpen(false);
  };

  const handleSendInvite = async () => {
    if (isGroupBusy) return;
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      void triggerErrorHaptic();
      setGroupFeedback({
        type: 'error',
        text: 'Masukkan alamat email akun CareFam yang valid.',
      });
      return;
    }

    setGroupFeedback(null);
    setIsGroupBusy(true);
    try {
      const created = await createFamilyInvitation({
        invitedEmail: cleanEmail,
        familyMemberId: linkTargetMemberId,
        relationship: inviteRelationship,
      });
      void triggerSuccessHaptic();
      setInviteEmail('');
      setLinkTargetMemberId(null);
      setGroupFeedback({
        type: 'success',
        text: `Undangan terkirim ke ${created.invitedEmail} (${created.inviteCode}).`,
      });
      await loadMembersFromDb(true);
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setGroupFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal mengirim undangan keluarga.',
      });
    } finally {
      setIsGroupBusy(false);
    }
  };

  const handleCopyInviteCode = async (inviteCode: string) => {
    try {
      await Clipboard.setStringAsync(inviteCode);
      void triggerSuccessHaptic();
      setGroupFeedback({
        type: 'success',
        text: `Kode undangan ${inviteCode} disalin.`,
      });
    } catch {
      setGroupFeedback({
        type: 'error',
        text: 'Gagal menyalin kode undangan.',
      });
    }
  };

  const handleShareInvite = async (invite: FamilyInvitationItem) => {
    const inviteLink = buildFamilyInviteLink(invite.inviteCode);
    const shareMessage = `Anda diundang bergabung ke Grup Keluarga CareFam.\nKode undangan: ${invite.inviteCode}\nTautan: ${inviteLink}`;

    if (Platform.OS === 'web') {
      try {
        await Clipboard.setStringAsync(shareMessage);
        void triggerSuccessHaptic();
        setGroupFeedback({
          type: 'success',
          text: `Detail undangan ${invite.inviteCode} disalin untuk dibagikan.`,
        });
      } catch {
        setGroupFeedback({
          type: 'error',
          text: 'Gagal menyalin detail undangan.',
        });
      }
      return;
    }

    try {
      await Share.share({
        title: 'Undangan Grup Keluarga CareFam',
        message: shareMessage,
      });
    } catch {
      setGroupFeedback({
        type: 'error',
        text: 'Gagal membuka menu berbagi perangkat.',
      });
    }
  };

  const handleCancelInvite = async (invite: FamilyInvitationItem) => {
    if (cancellingInviteId) return;
    setCancellingInviteId(invite.id);
    setGroupFeedback(null);
    try {
      await cancelFamilyInvitation(invite.id);
      void triggerSuccessHaptic();
      setGroupFeedback({
        type: 'success',
        text: `Undangan untuk ${invite.invitedEmail} dibatalkan.`,
      });
      await loadMembersFromDb(true);
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setGroupFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Gagal membatalkan undangan.',
      });
    } finally {
      setCancellingInviteId(null);
    }
  };

  const handleConfirmJoin = async () => {
    if (isGroupBusy) return;
    const cleanCode =
      joinPreview?.inviteCode || extractInviteCodeFromInput(joinCodeInput);

    if (!cleanCode) {
      setGroupFeedback({
        type: 'error',
        text: 'Masukkan kode undangan terlebih dahulu.',
      });
      return;
    }

    setGroupFeedback(null);
    setIsGroupBusy(true);
    try {
      await respondToFamilyInvitation({
        invitationId: joinPreview?.invitationId,
        inviteCode: cleanCode,
        accept: true,
      });
      void triggerSuccessHaptic();
      setJoinCodeInput('');
      setJoinPreview(null);
      setCanDirectJoinFallback(false);
      setGroupFeedback({
        type: 'success',
        text: 'Berhasil bergabung ke grup keluarga.',
      });
      await loadMembersFromDb(true);
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setGroupFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Kode undangan tidak valid atau sudah kedaluwarsa.',
      });
    } finally {
      setIsGroupBusy(false);
    }
  };

  const handleJoinAction = () => {
    if (joinPreview || canDirectJoinFallback) {
      void handleConfirmJoin();
    } else {
      void runPreviewCode(joinCodeInput);
    }
  };

  const handleTransferOwnership = (
    familyId: string,
    targetMember: FamilyMember
  ) => {
    if (!targetMember.userId || isGroupBusy) return;
    const targetUserId = targetMember.userId;
    const message = `Alihkan kepemilikan grup kepada "${targetMember.name}"? Peran akses Anda akan menjadi Anggota dan Anda dapat keluar dari grup kapan saja. Hubungan keluarga tidak akan berubah.`;

    const doTransfer = async () => {
      setActionMember(null);
      setIsGroupBusy(true);
      setGroupFeedback(null);
      try {
        await transferFamilyOwnership(familyId, targetUserId);
        void triggerSuccessHaptic();
        setIsTransferPanelOpen(false);
        const successMsg = `Kepemilikan grup berhasil dialihkan ke ${targetMember.name}.`;
        setGroupFeedback({
          type: 'success',
          text: successMsg,
        });
        await loadMembersFromDb(true);
        if (!isGroupModalOpen) {
          if (Platform.OS === 'web') window.alert(successMsg);
          else Alert.alert('Berhasil', successMsg);
        }
      } catch (err: unknown) {
        void triggerErrorHaptic();
        const msg =
          err instanceof Error
            ? err.message
            : 'Gagal mengalihkan kepemilikan grup keluarga.';
        setGroupFeedback({ type: 'error', text: msg });
        if (!isGroupModalOpen) {
          if (Platform.OS === 'web') window.alert(msg);
          else Alert.alert('Gagal', msg);
        }
      } finally {
        setIsGroupBusy(false);
      }
    };

    if (Platform.OS === 'web') {
      const ok =
        typeof window !== 'undefined' ? window.confirm(message) : true;
      if (ok) void doTransfer();
      return;
    }

    Alert.alert('Alihkan Kepemilikan Grup', message, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Alihkan',
        onPress: () => {
          void doTransfer();
        },
      },
    ]);
  };

  const handleLeaveGroup = (group: FamilyGroupSummary) => {
    // Jika pemilik grup masih memiliki anggota terhubung lain, wajib alihkan kepemilikan dulu
    if (group.isOwner) {
      const candidates = members.filter(
        (m) =>
          m.familyId === group.id &&
          Boolean(m.userId) &&
          m.userId !== activeUserId
      );
      if (candidates.length > 0) {
        setGroupFeedback(null);
        setIsTransferPanelOpen(true);
        return;
      }
    }

    const doLeave = async () => {
      setIsGroupBusy(true);
      setGroupFeedback(null);
      try {
        await leaveFamilyGroup(group.id);
        void triggerSuccessHaptic();
        setIsTransferPanelOpen(false);
        setGroupFeedback({
          type: 'success',
          text: `Anda telah keluar dari grup "${group.familyName}".`,
        });
        await loadMembersFromDb(true);
      } catch (err: unknown) {
        void triggerErrorHaptic();
        setGroupFeedback({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Gagal keluar dari grup keluarga.',
        });
      } finally {
        setIsGroupBusy(false);
      }
    };

    const confirmMsg = group.isOwner
      ? `Keluar dan hapus grup "${group.familyName}" karena tidak ada anggota lain?`
      : `Keluar dari grup keluarga "${group.familyName}"? Anda tidak akan lagi menerima notifikasi SOS dari grup ini.`;

    if (Platform.OS === 'web') {
      const ok =
        typeof window !== 'undefined' ? window.confirm(confirmMsg) : true;
      if (ok) void doLeave();
      return;
    }

    Alert.alert('Keluar dari Grup Keluarga', confirmMsg, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Keluar',
        style: 'destructive',
        onPress: () => {
          void doLeave();
        },
      },
    ]);
  };

  const handleRespondIncoming = async (
    invite: FamilyInvitationItem,
    accept: boolean
  ) => {
    if (isGroupBusy) return;
    setIsGroupBusy(true);
    try {
      await respondToFamilyInvitation({ invitationId: invite.id, accept });
      void triggerSuccessHaptic();
      await loadMembersFromDb(true);
    } catch (err: unknown) {
      void triggerErrorHaptic();
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal merespons undangan keluarga.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Gagal', msg);
    } finally {
      setIsGroupBusy(false);
    }
  };

  const handleRemoveOrDeleteMember = (member: FamilyMember) => {
    setActionMember(null);
    const isLinked = Boolean(member.userId);
    const title = isLinked ? 'Keluarkan dari Grup' : 'Hapus Anggota Keluarga';
    const message = isLinked
      ? `Keluarkan "${member.name}" dari grup keluarga? Akun CareFam dan nomor teleponnya tetap aman, tetapi tidak lagi terhubung ke grup ini.`
      : `Apakah Anda yakin ingin menghapus "${member.name}"? Tindakan ini tidak dapat dibatalkan.`;

    const executeRemove = async () => {
      const backup = [...members];
      const wasMonitored = monitoredMemberId === member.id;
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      if (wasMonitored) {
        setMonitoredMemberId(null);
      }
      deleteStoredFamilyMember(member.id);

      try {
        await removeFamilyMemberFromGroup(member.id);
        if (wasMonitored && activeUserId) {
          await saveMonitoredFamilyMemberId(activeUserId, null);
        }
        void triggerSuccessHaptic();
        await loadMembersFromDb(true);
      } catch (err: unknown) {
        void triggerErrorHaptic();
        setMembers(backup);
        if (wasMonitored) {
          setMonitoredMemberId(member.id);
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat mengeluarkan anggota keluarga.';
        if (Platform.OS === 'web') {
          window.alert(`Gagal: ${msg}`);
        } else {
          Alert.alert('Gagal', msg);
        }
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
          </View>

          {/* Dua Aksi Utama yang Jelas sesuai Role Akses Grup */}
          <View style={styles.headerQuickActions}>
            {isPrimaryGroupRegularMember && myOwnMember ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Edit profil dan hubungan keluarga saya"
                onPress={() => handleEditMember(myOwnMember)}
                style={({ pressed }) => [
                  styles.headerActionPrimaryBtn,
                  pressed && { opacity: 0.88 },
                ]}
              >
                <Ionicons name="create-outline" size={16} color="#FFFFFF" />
                <Text style={styles.headerActionPrimaryText} numberOfLines={1}>
                  Edit Profil Saya
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah anggota keluarga tanpa akun"
                onPress={handleAddMember}
                style={({ pressed }) => [
                  styles.headerActionPrimaryBtn,
                  pressed && { opacity: 0.88 },
                ]}
              >
                <Ionicons name="add" size={17} color="#FFFFFF" />
                <Text style={styles.headerActionPrimaryText} numberOfLines={1}>
                  Tambah Anggota
                </Text>
              </Pressable>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Buka Grup Keluarga untuk menghubungkan akun CareFam"
              onPress={() => handleOpenGroupSheet('invite', null)}
              style={({ pressed }) => [
                styles.headerActionSecondaryBtn,
                pressed && { opacity: 0.86 },
              ]}
            >
              <Ionicons
                name="people-outline"
                size={16}
                color={familyColors.primary}
              />
              <Text style={styles.headerActionSecondaryText} numberOfLines={1}>
                Grup Keluarga
              </Text>
            </Pressable>
          </View>

          {/* Compact Card Profil Dipantau dengan Toggle Interaktif */}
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
        {/* Undangan Grup Keluarga Masuk */}
        {incomingInvites.length > 0 ? (
          <View style={{ gap: 10 }}>
            {incomingInvites.map((invite) => (
              <View key={invite.id} style={styles.invitationCard}>
                <View style={styles.invitationBadgeRow}>
                  <Text style={styles.invitationTitle} numberOfLines={1}>
                    Undangan: {invite.familyName}
                  </Text>
                  <Text style={styles.inviteCodeText}>{invite.inviteCode}</Text>
                </View>
                <Text style={styles.invitationSub}>
                  {invite.inviterName} mengundang Anda bergabung sebagai{' '}
                  {invite.relationship}.
                </Text>
                <View style={styles.invitationActionsRow}>
                  <Pressable
                    style={styles.declineInviteBtn}
                    disabled={isGroupBusy}
                    onPress={() => {
                      void handleRespondIncoming(invite, false);
                    }}
                  >
                    <Text style={styles.declineInviteBtnText}>Tolak</Text>
                  </Pressable>
                  <Pressable
                    style={styles.acceptInviteBtn}
                    disabled={isGroupBusy}
                    onPress={() => {
                      void handleRespondIncoming(invite, true);
                    }}
                  >
                    <Text style={styles.acceptInviteBtnText}>
                      Gabung Keluarga
                    </Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        ) : null}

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
              placeholder="Cari nama atau hubungan..."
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
            <Text style={styles.stateDesc}>Memuat data keluarga...</Text>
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
            <Text style={styles.stateTitle}>Gagal Memuat Data</Text>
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
            <Text style={styles.stateTitle}>Belum Ada Anggota</Text>
            <Text style={styles.stateDesc}>
              Buat profil tanpa akun lewat Tambah Anggota, atau hubungkan akun
              CareFam lewat Grup Keluarga.
            </Text>
            <View style={styles.emptyActionsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah anggota tanpa akun"
                style={({ pressed }) => [
                  styles.emptyPrimaryBtn,
                  pressed && { opacity: 0.88 },
                ]}
                onPress={handleAddMember}
              >
                <Ionicons name="add" size={17} color="#FFFFFF" />
                <Text style={styles.primaryCtaText}>Tambah Anggota</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hubungkan akun lewat Grup Keluarga"
                style={({ pressed }) => [
                  styles.emptySecondaryBtn,
                  pressed && { opacity: 0.86 },
                ]}
                onPress={() => handleOpenGroupSheet('invite', null)}
              >
                <Ionicons
                  name="people-outline"
                  size={16}
                  color={familyColors.primary}
                />
                <Text style={styles.emptySecondaryText}>Grup Keluarga</Text>
              </Pressable>
            </View>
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
            <Text style={styles.stateTitle}>Tidak Ditemukan</Text>
            <Text style={styles.stateDesc}>
              Tidak ada anggota yang cocok dengan &quot;{searchQuery.trim()}
              &quot;.
            </Text>
          </View>
        ) : (
          <View style={styles.listGroup}>
            {filteredMembers.map((member) => {
              const isMonitored = member.id === monitoredMemberId;
              const isLinkedAccount = Boolean(member.userId);
              const memberRole = resolveEffectiveMemberRole(
                member,
                familyGroups
              );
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
                      <Text style={styles.memberNameText} numberOfLines={1}>
                        {member.name}
                        {member.userId === activeUserId ? ' (Anda)' : ''}
                      </Text>

                      <View style={styles.memberMetaRow}>
                        <Text
                          style={styles.memberRelationText}
                          numberOfLines={1}
                        >
                          {member.relationship}
                        </Text>

                        {memberRole === 'owner' ? (
                          <View style={styles.ownerRoleBadge}>
                            <Ionicons
                              name="shield-checkmark"
                              size={10}
                              color={familyColors.primary}
                            />
                            <Text style={styles.ownerRoleBadgeText}>
                              Pemilik Grup
                            </Text>
                          </View>
                        ) : isLinkedAccount ? (
                          <View style={styles.linkedAccountBadge}>
                            <Ionicons
                              name="checkmark-circle"
                              size={11}
                              color="#15803D"
                            />
                            <Text style={styles.linkedAccountBadgeText}>
                              Akun Terhubung
                            </Text>
                          </View>
                        ) : (
                          <View style={styles.notMonitoredPill}>
                            <Text style={styles.notMonitoredPillText}>
                              Tanpa Akun
                            </Text>
                          </View>
                        )}

                        {isMonitored ? (
                          <View style={styles.monitoredStatusBadge}>
                            <Text style={styles.monitoredStatusBadgeText}>
                              Dipantau
                            </Text>
                          </View>
                        ) : null}
                      </View>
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

      {/* Action Bottom Sheet Anggota Keluarga */}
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

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Tutup menu anggota"
                  hitSlop={8}
                  style={styles.sheetCloseBtn}
                  onPress={() => setActionMember(null)}
                >
                  <Ionicons
                    name="close"
                    size={18}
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
                          ? 'Dipantau sebagai profil utama'
                          : 'Tidak Dipantau'}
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

                {/* 2. Edit Profil (Hanya untuk Pemilik Grup atau Pemilik Profil Sendiri) */}
                {canEditFamilyMember(
                  actionMember,
                  activeUserId,
                  familyGroups
                ) ? (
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
                        {actionMember.userId === activeUserId
                          ? 'Ubah profil dan hubungan keluarga Anda'
                          : 'Perbarui profil dan hubungan anggota'}
                      </Text>
                    </View>
                  </Pressable>
                ) : null}

                {/* 3. Hubungkan Akun CareFam jika profil belum terhubung & pengguna adalah pemilik */}
                {!actionMember.userId &&
                isFamilyOwnerInGroups(actionMember.familyId, familyGroups) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => handleOpenGroupSheet('invite', actionMember)}
                    style={styles.sheetActionRow}
                  >
                    <View style={styles.sheetActionIconWrap}>
                      <Ionicons
                        name="link-outline"
                        size={18}
                        color={familyColors.secondary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.sheetActionTitle}>
                        Hubungkan ke Akun CareFam
                      </Text>
                      <Text style={styles.sheetActionSub}>
                        Undang via email untuk sinkronisasi grup & SOS
                      </Text>
                    </View>
                  </Pressable>
                ) : null}

                {/* 4. Alihkan Kepemilikan (Khusus Pemilik Grup ke Anggota Terhubung Lain) */}
                {actionMember.familyId &&
                actionMember.userId &&
                actionMember.userId !== activeUserId &&
                isFamilyOwnerInGroups(actionMember.familyId, familyGroups) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      handleTransferOwnership(
                        actionMember.familyId!,
                        actionMember
                      )
                    }
                    style={styles.sheetActionRow}
                  >
                    <View style={styles.sheetActionIconWrap}>
                      <Ionicons
                        name="swap-horizontal-outline"
                        size={18}
                        color={familyColors.secondary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.sheetActionTitle}>
                        Jadikan Pemilik Grup
                      </Text>
                      <Text style={styles.sheetActionSub}>
                        Alihkan hak kelola grup ke {actionMember.name}
                      </Text>
                    </View>
                  </Pressable>
                ) : null}

                {/* 5. Keluarkan Anggota / Hapus (Khusus Pemilik Grup) */}
                {canRemoveFamilyMember(
                  actionMember,
                  activeUserId,
                  familyGroups
                ) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => handleRemoveOrDeleteMember(actionMember)}
                    style={[styles.sheetActionRow, styles.sheetActionRowDanger]}
                  >
                    <View
                      style={[
                        styles.sheetActionIconWrap,
                        styles.sheetActionIconWrapDanger,
                      ]}
                    >
                      <Ionicons
                        name={
                          actionMember.userId ? 'exit-outline' : 'trash-outline'
                        }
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
                        {actionMember.userId
                          ? 'Keluarkan dari Grup'
                          : 'Hapus Anggota'}
                      </Text>
                      <Text style={styles.sheetActionSub}>
                        {actionMember.userId
                          ? 'Lepas akun ini dari grup keluarga'
                          : 'Hapus profil ini dari daftar keluarga'}
                      </Text>
                    </View>
                  </Pressable>
                ) : null}

                {/* 6. Keluar dari Grup secara Mandiri (Khusus Anggota Biasa pada Profilnya Sendiri) */}
                {actionMember.familyId &&
                actionMember.userId === activeUserId &&
                !isFamilyOwnerInGroups(actionMember.familyId, familyGroups) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      const targetGroup = familyGroups.find(
                        (g) => g.id === actionMember.familyId
                      );
                      setActionMember(null);
                      if (targetGroup) {
                        handleLeaveGroup(targetGroup);
                      }
                    }}
                    style={[styles.sheetActionRow, styles.sheetActionRowDanger]}
                  >
                    <View
                      style={[
                        styles.sheetActionIconWrap,
                        styles.sheetActionIconWrapDanger,
                      ]}
                    >
                      <Ionicons
                        name="exit-outline"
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
                        Keluar dari Grup
                      </Text>
                      <Text style={styles.sheetActionSub}>
                        Lepas akun Anda dari grup keluarga ini
                      </Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>

      {/* Bottom Sheet Grup Keluarga (Redesign iOS Modern, Dinamis & Safe-Area) */}
      <Modal
        visible={isGroupModalOpen}
        transparent
        animationType="fade"
        onRequestClose={handleCloseGroupSheet}
      >
        <KeyboardAvoidingView
          style={styles.sheetKeyboardWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable
            style={styles.modalBackdrop}
            onPress={handleCloseGroupSheet}
          >
            <Pressable
              style={[
                styles.groupSheetContainer,
                { paddingBottom: Math.max(insets.bottom + 20, 26) },
              ]}
              onPress={(e) => e.stopPropagation()}
            >
              <View style={styles.sheetHandle} />

              {/* Header Sheet */}
              <View style={styles.groupSheetHeader}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.groupSheetTitle}>Grup Keluarga</Text>
                  <View style={styles.groupSheetSubtitleRow}>
                    <Text style={styles.groupSheetSubtitle} numberOfLines={1}>
                      {primaryGroup
                        ? `${primaryGroup.familyName} • ${primaryGroup.linkedAccounts} akun terhubung`
                        : 'Hubungkan akun CareFam anggota keluarga'}
                    </Text>
                    {primaryGroup ? (
                      <Pressable
                        hitSlop={6}
                        disabled={isGroupBusy}
                        onPress={() => handleLeaveGroup(primaryGroup)}
                      >
                        <Text style={styles.groupLeaveLink}>Keluar</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Tutup Grup Keluarga"
                  hitSlop={8}
                  style={styles.sheetCloseBtn}
                  onPress={handleCloseGroupSheet}
                >
                  <Ionicons
                    name="close"
                    size={18}
                    color={familyColors.primary}
                  />
                </Pressable>
              </View>

              {/* Segmented Control Modern: Undang & Gabung */}
              <View style={styles.segmentedControl}>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: groupTab === 'invite' }}
                  style={[
                    styles.segmentedBtn,
                    groupTab === 'invite' && styles.segmentedBtnActive,
                  ]}
                  onPress={() => {
                    void triggerSelectionHaptic();
                    setGroupTab('invite');
                    setGroupFeedback(null);
                  }}
                >
                  <Text
                    style={[
                      styles.segmentedText,
                      groupTab === 'invite' && styles.segmentedTextActive,
                    ]}
                  >
                    Undang
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: groupTab === 'join' }}
                  style={[
                    styles.segmentedBtn,
                    groupTab === 'join' && styles.segmentedBtnActive,
                  ]}
                  onPress={() => {
                    void triggerSelectionHaptic();
                    setGroupTab('join');
                    setGroupFeedback(null);
                  }}
                >
                  <Text
                    style={[
                      styles.segmentedText,
                      groupTab === 'join' && styles.segmentedTextActive,
                    ]}
                  >
                    Gabung
                  </Text>
                </Pressable>
              </View>

              {/* Konten Scrollable agar tidak terpotong di layar kecil maupun saat keyboard aktif */}
              <ScrollView
                bounces={false}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.sheetScrollContent}
              >
                {isTransferPanelOpen &&
                primaryGroup?.isOwner &&
                transferCandidates.length > 0 ? (
                  <View style={styles.transferBox}>
                    <Text style={styles.transferTitle}>
                      Alihkan Kepemilikan Sebelum Keluar
                    </Text>
                    <Text style={styles.transferDesc}>
                      Pilih anggota terhubung yang akan menjadi pemilik grup
                      baru sebelum Anda keluar dari grup ini.
                    </Text>
                    {transferCandidates.map((candidate) => (
                      <View
                        key={candidate.id}
                        style={styles.transferCandidateRow}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            style={styles.transferCandidateName}
                            numberOfLines={1}
                          >
                            {candidate.name}
                          </Text>
                          <Text
                            style={styles.transferCandidateRel}
                            numberOfLines={1}
                          >
                            {candidate.relationship}
                          </Text>
                        </View>
                        <Pressable
                          disabled={isGroupBusy}
                          onPress={() =>
                            handleTransferOwnership(primaryGroup.id, candidate)
                          }
                          style={styles.transferSelectPill}
                        >
                          <Text style={styles.transferSelectPillText}>
                            Pilih
                          </Text>
                        </Pressable>
                      </View>
                    ))}
                    <Pressable
                      onPress={() => setIsTransferPanelOpen(false)}
                      style={styles.sheetSecondaryBtn}
                    >
                      <Text style={styles.sheetSecondaryBtnText}>Batal</Text>
                    </Pressable>
                  </View>
                ) : null}

                {groupFeedback ? (
                  <View
                    style={[
                      styles.sheetFeedbackBox,
                      groupFeedback.type === 'success'
                        ? styles.sheetFeedbackSuccess
                        : styles.sheetFeedbackError,
                    ]}
                  >
                    <Ionicons
                      name={
                        groupFeedback.type === 'success'
                          ? 'checkmark-circle'
                          : 'alert-circle'
                      }
                      size={17}
                      color={
                        groupFeedback.type === 'success'
                          ? '#15803D'
                          : '#DC2626'
                      }
                    />
                    <Text
                      style={[
                        styles.sheetFeedbackText,
                        {
                          color:
                            groupFeedback.type === 'success'
                              ? '#15803D'
                              : '#DC2626',
                        },
                      ]}
                    >
                      {groupFeedback.text}
                    </Text>
                  </View>
                ) : null}

                {groupTab === 'invite' ? (
                  <>
                    <View style={styles.sheetFieldWrap}>
                      <Text style={styles.sheetFieldLabel}>
                        Email Akun CareFam
                      </Text>
                      <TextInput
                        style={styles.sheetInput}
                        placeholder="contoh@email.com"
                        placeholderTextColor="#8A9BB0"
                        value={inviteEmail}
                        onChangeText={setInviteEmail}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="email-address"
                        returnKeyType="send"
                        onSubmitEditing={() => {
                          void handleSendInvite();
                        }}
                      />
                    </View>

                    {unlinkedDependents.length > 0 ? (
                      <View style={styles.sheetFieldWrap}>
                        <Text style={styles.sheetFieldLabel}>
                          Tautkan Profil (Opsional)
                        </Text>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={{ gap: 6 }}
                        >
                          <Pressable
                            style={[
                              styles.chip,
                              linkTargetMemberId === null &&
                                styles.chipSelected,
                            ]}
                            onPress={() => {
                              setLinkTargetMemberId(null);
                              setInviteRelationship('Keluarga');
                            }}
                          >
                            <Text
                              style={[
                                styles.chipText,
                                linkTargetMemberId === null &&
                                  styles.chipTextSelected,
                              ]}
                            >
                              Anggota Baru
                            </Text>
                          </Pressable>

                          {unlinkedDependents.map((m) => (
                            <Pressable
                              key={m.id}
                              style={[
                                styles.chip,
                                linkTargetMemberId === m.id &&
                                  styles.chipSelected,
                              ]}
                              onPress={() => {
                                setLinkTargetMemberId(m.id);
                                setInviteRelationship(m.relationship);
                              }}
                            >
                              <Text
                                style={[
                                  styles.chipText,
                                  linkTargetMemberId === m.id &&
                                    styles.chipTextSelected,
                                ]}
                              >
                                {m.name}
                              </Text>
                            </Pressable>
                          ))}
                        </ScrollView>
                      </View>
                    ) : null}

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Kirim Undangan"
                      style={({ pressed }) => [
                        styles.sheetPrimaryBtn,
                        isGroupBusy && styles.sheetPrimaryBtnDisabled,
                        pressed && !isGroupBusy && { opacity: 0.9 },
                      ]}
                      disabled={isGroupBusy}
                      onPress={() => {
                        void handleSendInvite();
                      }}
                    >
                      {isGroupBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Ionicons
                          name="paper-plane-outline"
                          size={16}
                          color="#FFFFFF"
                        />
                      )}
                      <Text style={styles.sheetPrimaryBtnText}>
                        {isGroupBusy ? 'Mengirim...' : 'Kirim Undangan'}
                      </Text>
                    </Pressable>

                    {outgoingInvites.length > 0 ? (
                      <View style={styles.inviteSectionWrap}>
                        <Text style={styles.inviteSectionLabel}>
                          Status Undangan ({outgoingInvites.length})
                        </Text>

                        <View style={styles.inviteListBox}>
                          {outgoingInvites.slice(0, 5).map((inv, idx, arr) => {
                            const statusMeta = getInviteStatusMeta(inv.status);
                            const isLast = idx === arr.length - 1;
                            const isCancelling = cancellingInviteId === inv.id;

                            return (
                              <View
                                key={inv.id}
                                style={[
                                  styles.inviteListItem,
                                  isLast && styles.inviteListItemLast,
                                ]}
                              >
                                <View style={styles.inviteRowTop}>
                                  <Text
                                    style={styles.inviteEmailText}
                                    numberOfLines={1}
                                  >
                                    {inv.invitedEmail}
                                  </Text>
                                  <View
                                    style={[
                                      styles.inviteStatusPill,
                                      statusMeta.pillStyle,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.inviteStatusText,
                                        statusMeta.textStyle,
                                      ]}
                                    >
                                      {statusMeta.label}
                                    </Text>
                                  </View>
                                </View>

                                {inv.inviteCode ? (
                                  <View style={styles.inviteCodeActionRow}>
                                    <View style={styles.inviteCodeBadge}>
                                      <Text style={styles.inviteCodeText}>
                                        {inv.inviteCode}
                                      </Text>
                                    </View>

                                    <View style={styles.inviteQuickActions}>
                                      {inv.status === 'pending' ? (
                                        <>
                                          <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={`Salin kode ${inv.inviteCode}`}
                                            style={styles.inviteMiniBtn}
                                            onPress={() => {
                                              void handleCopyInviteCode(
                                                inv.inviteCode
                                              );
                                            }}
                                          >
                                            <Ionicons
                                              name="copy-outline"
                                              size={13}
                                              color={familyColors.secondary}
                                            />
                                            <Text
                                              style={styles.inviteMiniBtnText}
                                            >
                                              Salin
                                            </Text>
                                          </Pressable>

                                          <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={`Bagikan undangan ${inv.inviteCode}`}
                                            style={styles.inviteMiniBtn}
                                            onPress={() => {
                                              void handleShareInvite(inv);
                                            }}
                                          >
                                            <Ionicons
                                              name="share-social-outline"
                                              size={13}
                                              color={familyColors.secondary}
                                            />
                                            <Text
                                              style={styles.inviteMiniBtnText}
                                            >
                                              Bagikan
                                            </Text>
                                          </Pressable>
                                        </>
                                      ) : null}

                                      {inv.status === 'pending' ||
                                      inv.status === 'expired' ? (
                                        <Pressable
                                          accessibilityRole="button"
                                          accessibilityLabel={`Batalkan undangan ${inv.invitedEmail}`}
                                          disabled={isCancelling}
                                          style={styles.inviteCancelBtn}
                                          onPress={() => {
                                            void handleCancelInvite(inv);
                                          }}
                                        >
                                          <Text
                                            style={styles.inviteCancelBtnText}
                                          >
                                            {isCancelling ? '...' : 'Batalkan'}
                                          </Text>
                                        </Pressable>
                                      ) : null}
                                    </View>
                                  </View>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      </View>
                    ) : null}
                  </>
                ) : (
                  <>
                    <View style={styles.sheetFieldWrap}>
                      <Text style={styles.sheetFieldLabel}>Kode Undangan</Text>
                      <TextInput
                        style={styles.sheetCodeInput}
                        placeholder="Contoh: CF-A1B2C3"
                        placeholderTextColor="#8A9BB0"
                        value={joinCodeInput}
                        onChangeText={(text) => {
                          setJoinCodeInput(text);
                          setJoinPreview(null);
                          setCanDirectJoinFallback(false);
                          if (groupFeedback) setGroupFeedback(null);
                        }}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        returnKeyType="done"
                        onSubmitEditing={handleJoinAction}
                      />
                    </View>

                    {joinPreview ? (
                      <View style={styles.joinPreviewCard}>
                        <View style={styles.joinPreviewHeader}>
                          <View style={styles.joinPreviewIconWrap}>
                            <Ionicons
                              name="people"
                              size={17}
                              color={familyColors.secondary}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text
                              style={styles.joinPreviewTitle}
                              numberOfLines={1}
                            >
                              {joinPreview.familyName}
                            </Text>
                            <Text style={styles.joinPreviewSub}>
                              Konfirmasi keluarga yang akan diikuti
                            </Text>
                          </View>
                        </View>

                        <View style={styles.joinPreviewMetaList}>
                          <View style={styles.joinPreviewRow}>
                            <Text style={styles.joinPreviewKey}>
                              Diundang oleh
                            </Text>
                            <Text style={styles.joinPreviewVal}>
                              {joinPreview.inviterName}
                            </Text>
                          </View>
                          <View style={styles.joinPreviewRow}>
                            <Text style={styles.joinPreviewKey}>Peran</Text>
                            <Text style={styles.joinPreviewVal}>
                              {joinPreview.relationship}
                            </Text>
                          </View>
                          <View style={styles.joinPreviewRow}>
                            <Text style={styles.joinPreviewKey}>
                              Jumlah Anggota
                            </Text>
                            <Text style={styles.joinPreviewVal}>
                              {joinPreview.memberCount} anggota
                            </Text>
                          </View>
                        </View>
                      </View>
                    ) : null}

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Gabung Keluarga"
                      style={({ pressed }) => [
                        styles.sheetPrimaryBtn,
                        isGroupBusy && styles.sheetPrimaryBtnDisabled,
                        pressed && !isGroupBusy && { opacity: 0.9 },
                      ]}
                      disabled={isGroupBusy}
                      onPress={handleJoinAction}
                    >
                      {isGroupBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Ionicons
                          name={
                            joinPreview
                              ? 'checkmark-circle-outline'
                              : 'enter-outline'
                          }
                          size={17}
                          color="#FFFFFF"
                        />
                      )}
                      <Text style={styles.sheetPrimaryBtnText}>
                        {isGroupBusy
                          ? 'Memproses...'
                          : joinPreview
                            ? 'Konfirmasi & Gabung Keluarga'
                            : 'Gabung Keluarga'}
                      </Text>
                    </Pressable>

                    {joinPreview ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Ganti kode undangan"
                        disabled={isGroupBusy}
                        style={styles.sheetSecondaryBtn}
                        onPress={() => {
                          setJoinPreview(null);
                          setGroupFeedback(null);
                        }}
                      >
                        <Text style={styles.sheetSecondaryBtnText}>
                          Ganti Kode
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
              </ScrollView>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
