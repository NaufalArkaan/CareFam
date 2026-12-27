import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getFloatingNavBottomPadding } from '../components/navigation/FloatingBottomNav';
import { useAuth } from '../context/AuthContext';
import { signOutUser } from '../services/authService';
import {
  formatIndonesianPhoneDisplay,
  getUserAccountProfile,
  subscribeUserProfile,
  updateUserAccountProfile,
  UserAccountProfile,
  validateAndNormalizeIndonesianPhone,
} from '../services/profileService';
import { profileColors, styles } from '../styles/userProfile.styles';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSuccessHaptic,
  triggerWarningHaptic,
} from '../utils/haptics';
import { getUserInitials } from '../utils/userDashboard';

export default function UserProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, signOut } = useAuth();

  const [profile, setProfile] = useState<UserAccountProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  // State Bottom Sheet Edit Profil (draft terpisah — tidak mengubah tampilan sebelum benar-benar tersimpan)
  const [isEditVisible, setIsEditVisible] = useState<boolean>(false);
  const [draftFullName, setDraftFullName] = useState<string>('');
  const [draftPhone, setDraftPhone] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const loadProfile = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshing(true);
    else setIsLoading(true);
    try {
      const data = await getUserAccountProfile();
      if (data) setProfile(data);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadProfile(false);
    }, [loadProfile])
  );

  useEffect(() => {
    return subscribeUserProfile(() => {
      void loadProfile(false);
    });
  }, [loadProfile]);

  const handleOpenEdit = () => {
    void triggerLightImpact();
    setFormError(null);
    setDraftFullName(
      profile?.fullName ||
        (user?.user_metadata?.full_name as string | undefined) ||
        ''
    );
    setDraftPhone(profile?.phoneNumber || '');
    setIsEditVisible(true);
  };

  const handleCloseEdit = () => {
    if (isSaving) return;
    setIsEditVisible(false);
    setFormError(null);
  };

  const handleSaveProfile = async () => {
    const cleanName = draftFullName.trim();
    if (!cleanName) {
      void triggerWarningHaptic();
      setFormError('Nama lengkap tidak boleh kosong.');
      return;
    }

    const phoneValidation = validateAndNormalizeIndonesianPhone(draftPhone);
    if (!phoneValidation.valid) {
      void triggerWarningHaptic();
      setFormError(phoneValidation.error || 'Format nomor telepon tidak valid.');
      return;
    }

    setFormError(null);
    setIsSaving(true);

    try {
      const updated = await updateUserAccountProfile({
        fullName: cleanName,
        phoneNumber: phoneValidation.normalized,
      });
      setProfile(updated);
      setIsEditVisible(false);
      void triggerSuccessHaptic();
      setSaveFeedback('Perubahan profil berhasil disimpan dan disinkronkan.');
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setFormError(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan perubahan profil. Coba lagi.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const executeLogout = async () => {
    try {
      await signOut();
      await signOutUser();
      router.replace('/login');
    } catch (error) {
      console.error('[UserProfile] Gagal melakukan logout:', error);
      if (Platform.OS !== 'web') {
        Alert.alert(
          'Gagal Keluar',
          'Terjadi kesalahan saat mengakhiri sesi. Silakan coba lagi.'
        );
      }
    }
  };

  const handleLogoutConfirmation = () => {
    if (Platform.OS === 'web') {
      const confirmed =
        typeof window !== 'undefined'
          ? window.confirm('Apakah Anda yakin ingin keluar dari akun CareFam?')
          : true;
      if (confirmed) {
        void executeLogout();
      }
      return;
    }

    Alert.alert(
      'Keluar dari Akun',
      'Apakah Anda yakin ingin keluar dari akun CareFam?',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Keluar',
          style: 'destructive',
          onPress: () => {
            void executeLogout();
          },
        },
      ],
      { cancelable: true }
    );
  };

  const displayName =
    profile?.fullName ||
    (user?.user_metadata?.full_name as string | undefined) ||
    'Pengguna CareFam';
  const displayEmail = profile?.email || user?.email || '-';
  const formattedPhone = formatIndonesianPhoneDisplay(profile?.phoneNumber);
  const hasPhone = Boolean(formattedPhone);
  const avatarUrl =
    profile?.avatarUrl ||
    (user?.user_metadata?.avatar_url as string | undefined) ||
    (user?.user_metadata?.picture as string | undefined);
  const initials = getUserInitials(displayName);
  const memberCount = profile?.memberCount ?? 0;

  const accountRows: ReadonlyArray<{
    key: string;
    label: string;
    value: string;
    icon: keyof typeof Ionicons.glyphMap;
    isMuted?: boolean;
  }> = [
    {
      key: 'fullName',
      label: 'Nama Lengkap',
      value: displayName,
      icon: 'person-outline',
    },
    {
      key: 'email',
      label: 'Email',
      value: displayEmail,
      icon: 'mail-outline',
    },
    {
      key: 'phone',
      label: 'Nomor Telepon',
      value: hasPhone ? (formattedPhone as string) : 'Belum Ditambahkan',
      icon: 'call-outline',
      isMuted: !hasPhone,
    },
    {
      key: 'members',
      label: 'Anggota Keluarga',
      value: `${memberCount} orang`,
      icon: 'people-outline',
    },
    {
      key: 'status',
      label: 'Status Akun',
      value: profile?.accountStatus || 'Aktif',
      icon: 'shield-checkmark-outline',
    },
  ];

  return (
    <View style={styles.container}>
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
              void loadProfile(true);
            }}
            tintColor={profileColors.secondary}
            colors={[profileColors.secondary]}
          />
        }
      >
        {/* Header Gradasi Lembut + Kartu Identitas Glassmorphism */}
        <LinearGradient
          colors={['#CFE4FA', '#E5F0FC', '#F7FAFE']}
          locations={[0, 0.56, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.heroWrapper,
            { paddingTop: Math.max(insets.top + 10, 18) },
          ]}
        >
          <View pointerEvents="none" style={styles.abstractOrbTopRight} />
          <View pointerEvents="none" style={styles.abstractOrbBottomLeft} />

          <View style={styles.topBar}>
            <Text style={styles.pageTitle}>Profil</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit profil pengguna"
              onPress={handleOpenEdit}
              style={({ pressed }) => [
                styles.editProfileHeaderBtn,
                pressed && { opacity: 0.84 },
              ]}
            >
              <Ionicons name="create-outline" size={14} color="#FFFFFF" />
              <Text style={styles.editProfileHeaderBtnText}>Edit Profil</Text>
            </Pressable>
          </View>

          <View style={styles.identityGlassCard}>
            <View style={styles.avatarRing}>
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
              ) : (
                <LinearGradient
                  colors={['#DCEAF8', '#BFD9F5']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.avatarFallback}
                >
                  <Text style={styles.avatarInitials}>{initials}</Text>
                </LinearGradient>
              )}
            </View>

            <View style={styles.identityInfo}>
              <Text style={styles.fullNameText} numberOfLines={2}>
                {displayName}
              </Text>
              <Text style={styles.emailText} numberOfLines={1}>
                {displayEmail}
              </Text>
              <View style={styles.badgeRow}>
                <View style={styles.statusBadge}>
                  <Ionicons
                    name="checkmark-circle"
                    size={12}
                    color={profileColors.secondary}
                  />
                  <Text style={styles.statusBadgeText}>Aktif</Text>
                </View>
                <View style={styles.familyBadge}>
                  <Ionicons
                    name="people-outline"
                    size={12}
                    color={profileColors.muted}
                  />
                  <Text style={styles.familyBadgeText}>
                    {memberCount} Keluarga
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </LinearGradient>

        <View style={styles.contentBody}>
          {isLoading && !profile ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={profileColors.secondary} />
              <Text style={styles.loadingText}>Memuat informasi akun...</Text>
            </View>
          ) : null}

          {saveFeedback ? (
            <View style={styles.feedbackToast}>
              <Ionicons name="checkmark-circle" size={17} color="#15803D" />
              <Text style={styles.feedbackToastText}>{saveFeedback}</Text>
            </View>
          ) : null}

          {/* Opsi Lengkapi Nomor Telepon untuk Pengguna Lama (Tanpa Menghalangi Akses) */}
          {!isLoading && !hasPhone ? (
            <View style={styles.phonePromptBanner}>
              <View style={styles.phonePromptLeft}>
                <View style={styles.rowIconCircle}>
                  <Ionicons
                    name="call-outline"
                    size={16}
                    color={profileColors.secondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.phonePromptTitle}>
                    Nomor Telepon Belum Ditambahkan
                  </Text>
                  <Text style={styles.phonePromptSub}>
                    Lengkapi kontak akun untuk memudahkan komunikasi keluarga.
                  </Text>
                </View>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={handleOpenEdit}
                style={styles.phonePromptBtn}
              >
                <Text style={styles.phonePromptBtnText}>Lengkapi</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Informasi Akun */}
          <View style={styles.sectionGroup}>
            <Text style={styles.sectionLabel}>Informasi Akun</Text>
            <View style={styles.insetCard}>
              {accountRows.map((row, index) => {
                const isLast = index === accountRows.length - 1;
                return (
                  <View
                    key={row.key}
                    style={[styles.infoRow, !isLast && styles.infoRowBorder]}
                  >
                    <View style={styles.rowLeft}>
                      <View style={styles.rowIconCircle}>
                        <Ionicons
                          name={row.icon}
                          size={16}
                          color={profileColors.secondary}
                        />
                      </View>
                      <Text style={styles.rowLabel}>{row.label}</Text>
                    </View>
                    <Text
                      style={[
                        styles.rowValue,
                        row.isMuted && styles.rowValueMuted,
                      ]}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                    >
                      {row.value}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* Pintasan Akun */}
          <View style={styles.sectionGroup}>
            <Text style={styles.sectionLabel}>Pengaturan Cepat</Text>
            <View style={styles.insetCard}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Edit profil pengguna"
                style={({ pressed }) => [
                  styles.actionRow,
                  styles.infoRowBorder,
                  { opacity: pressed ? 0.72 : 1 },
                ]}
                onPress={handleOpenEdit}
              >
                <View style={styles.rowLeft}>
                  <View style={styles.rowIconCircle}>
                    <Ionicons
                      name="create-outline"
                      size={16}
                      color={profileColors.secondary}
                    />
                  </View>
                  <Text style={styles.actionTitle}>Edit Profil</Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={profileColors.muted}
                />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kelola data keluarga"
                style={({ pressed }) => [
                  styles.actionRow,
                  styles.infoRowBorder,
                  { opacity: pressed ? 0.72 : 1 },
                ]}
                onPress={() => router.replace('/family')}
              >
                <View style={styles.rowLeft}>
                  <View style={styles.rowIconCircle}>
                    <Ionicons
                      name="people-outline"
                      size={16}
                      color={profileColors.secondary}
                    />
                  </View>
                  <Text style={styles.actionTitle}>Kelola Data Keluarga</Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={profileColors.muted}
                />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Buka pengaturan notifikasi"
                style={({ pressed }) => [
                  styles.actionRow,
                  styles.infoRowBorder,
                  { opacity: pressed ? 0.72 : 1 },
                ]}
                onPress={() => router.push('/notification-settings')}
              >
                <View style={styles.rowLeft}>
                  <View style={styles.rowIconCircle}>
                    <Ionicons
                      name="settings-outline"
                      size={16}
                      color={profileColors.secondary}
                    />
                  </View>
                  <Text style={styles.actionTitle}>Pengaturan Notifikasi</Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={profileColors.muted}
                />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Buka halaman laporan dan bantuan"
                style={({ pressed }) => [
                  styles.actionRow,
                  { opacity: pressed ? 0.72 : 1 },
                ]}
                onPress={() => router.push('/reports')}
              >
                <View style={styles.rowLeft}>
                  <View style={styles.rowIconCircle}>
                    <Ionicons
                      name="flag-outline"
                      size={16}
                      color={profileColors.secondary}
                    />
                  </View>
                  <Text style={styles.actionTitle}>Laporan & Bantuan</Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={profileColors.muted}
                />
              </Pressable>
            </View>
          </View>

          {/* Keluar dari Akun */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Keluar dari Akun"
            style={({ pressed }) => [
              styles.logoutButton,
              { opacity: pressed ? 0.8 : 1 },
            ]}
            onPress={handleLogoutConfirmation}
          >
            <Ionicons
              name="log-out-outline"
              size={19}
              color={profileColors.danger}
            />
            <Text style={styles.logoutButtonText}>Keluar dari Akun</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* Bottom Sheet Edit Profil (Nama Lengkap & Nomor Telepon Indonesia) */}
      <Modal
        visible={isEditVisible}
        transparent
        animationType="fade"
        onRequestClose={handleCloseEdit}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable
            style={styles.modalDismissArea}
            onPress={handleCloseEdit}
          />
          <View
            style={[
              styles.sheetContainer,
              { paddingBottom: Math.max(insets.bottom + 18, 24) },
            ]}
          >
            <View style={styles.sheetHandle} />

            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Edit Profil</Text>
              <Pressable
                hitSlop={8}
                disabled={isSaving}
                onPress={handleCloseEdit}
              >
                <Ionicons name="close" size={22} color={profileColors.primary} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {formError ? (
                <View style={styles.formErrorBox}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={16}
                    color={profileColors.danger}
                  />
                  <Text style={styles.formErrorText}>{formError}</Text>
                </View>
              ) : null}

              <Text style={styles.fieldLabel}>Nama Lengkap</Text>
              <TextInput
                style={styles.fieldInput}
                placeholder="Masukkan nama lengkap Anda"
                placeholderTextColor="#8A9BB0"
                value={draftFullName}
                onChangeText={setDraftFullName}
                autoCapitalize="words"
                maxLength={100}
                editable={!isSaving}
              />

              <Text style={styles.fieldLabel}>Nomor Telepon (Indonesia)</Text>
              <TextInput
                style={styles.fieldInput}
                placeholder="Contoh: 081234567890 atau +6281234567890"
                placeholderTextColor="#8A9BB0"
                value={draftPhone}
                onChangeText={setDraftPhone}
                keyboardType="phone-pad"
                maxLength={20}
                editable={!isSaving}
              />
              <Text style={styles.fieldHint}>
                Mendukung format 08 atau +62 (otomatis dinormalisasi ke +62).
                Nomor disimpan sebagai kontak akun dan tidak mengubah kontak
                darurat anggota keluarga lain.
              </Text>

              <Text style={styles.fieldLabel}>Email (Read-only)</Text>
              <View style={styles.fieldReadOnlyBox}>
                <Text style={styles.fieldReadOnlyText} numberOfLines={1}>
                  {displayEmail}
                </Text>
                <Ionicons
                  name="lock-closed-outline"
                  size={15}
                  color={profileColors.muted}
                />
              </View>

              <View style={styles.sheetActionsRow}>
                <Pressable
                  accessibilityRole="button"
                  disabled={isSaving}
                  onPress={handleCloseEdit}
                  style={styles.sheetCancelBtn}
                >
                  <Text style={styles.sheetCancelBtnText}>Batal</Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  disabled={isSaving}
                  onPress={() => {
                    void handleSaveProfile();
                  }}
                  style={[styles.sheetSaveBtn, isSaving && { opacity: 0.7 }]}
                >
                  {isSaving ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.sheetSaveBtnText}>Simpan</Text>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
