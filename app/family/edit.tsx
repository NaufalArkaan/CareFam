import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../context/AuthContext';
import { updateStoredFamilyMember } from '../../data/familyMembers';
import {
  canEditFamilyMember,
  extractSupabaseErrorMessage,
  getFamilyMemberDetail,
  getMyFamilyGroups,
  resolveEffectiveMemberRole,
  updateFamilyMember,
  validateBirthDateString,
} from '../../services/familyService';
import { familyColors, styles } from '../../styles/family.styles';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
  triggerWarningHaptic,
} from '../../utils/haptics';

const RELATIONSHIP_OPTIONS = [
  'Kepala Keluarga',
  'Istri',
  'Suami',
  'Anak',
  'Ayah',
  'Ibu',
  'Kakek',
  'Nenek',
  'Saudara',
] as const;

const GENDER_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'male', label: 'Laki-laki' },
  { key: 'female', label: 'Perempuan' },
];

const BLOOD_TYPES = ['A', 'B', 'AB', 'O'] as const;

export default function EditFamilyMemberScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const activeUserId = user?.id ?? '';
  const params = useLocalSearchParams<{ id?: string }>();
  const memberId = params.id ? String(params.id).trim() : '';

  const [name, setName] = useState<string>('');
  const [birthDate, setBirthDate] = useState<string>('');
  const [relationship, setRelationship] = useState<string>('');
  const [emergencyContact, setEmergencyContact] = useState<string>('');
  const [gender, setGender] = useState<string>('');
  const [bloodType, setBloodType] = useState<string>('');
  const [allergies, setAllergies] = useState<string>('');
  const [accessRoleLabel, setAccessRoleLabel] = useState<string>('');

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [memberNotFound, setMemberNotFound] = useState<boolean>(false);
  const [accessDenied, setAccessDenied] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;

    async function loadMemberData() {
      if (!memberId) {
        if (isMounted) {
          setMemberNotFound(true);
          setIsLoading(false);
        }
        return;
      }

      setIsLoading(true);
      setErrorMessage('');
      setAccessDenied(false);

      try {
        const [dbMember, groups] = await Promise.all([
          getFamilyMemberDetail(memberId),
          getMyFamilyGroups(),
        ]);

        if (dbMember && isMounted) {
          const allowed = canEditFamilyMember(dbMember, activeUserId, groups);
          setAccessDenied(!allowed);

          const effectiveRole = resolveEffectiveMemberRole(dbMember, groups);
          setAccessRoleLabel(
            dbMember.userId
              ? effectiveRole === 'owner'
                ? 'Pemilik Grup'
                : 'Anggota Grup'
              : 'Profil Tanpa Akun'
          );

          setName(dbMember.name);
          setBirthDate(dbMember.birthDate || '');
          setRelationship(dbMember.relationship);
          setEmergencyContact(dbMember.emergencyContact || '');
          setGender(dbMember.gender || '');
          setBloodType(dbMember.bloodType || '');
          setAllergies(dbMember.allergies || '');
          setMemberNotFound(false);
        } else if (isMounted) {
          setMemberNotFound(true);
        }
      } catch {
        if (isMounted) setMemberNotFound(true);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    void loadMemberData();
    return () => {
      isMounted = false;
    };
  }, [memberId, activeUserId]);

  const handleCancel = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/family');
    }
  };

  const handleSubmit = async () => {
    if (accessDenied) return;

    if (!name.trim() || !relationship.trim()) {
      void triggerWarningHaptic();
      setErrorMessage('Nama lengkap dan hubungan keluarga wajib diisi.');
      return;
    }

    if (birthDate.trim()) {
      const birthValidation = validateBirthDateString(birthDate);
      if (!birthValidation.valid) {
        void triggerWarningHaptic();
        setErrorMessage(
          birthValidation.error ||
            'Format tanggal lahir harus YYYY-MM-DD (contoh: 1991-02-28).'
        );
        return;
      }
    }

    if (emergencyContact.trim().length > 25) {
      void triggerWarningHaptic();
      setErrorMessage('Nomor kontak darurat maksimal 25 karakter.');
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const updated = await updateFamilyMember(memberId, {
        name: name.trim(),
        birthDate: birthDate.trim(),
        relationship: relationship.trim(),
        emergencyContact: emergencyContact.trim(),
        gender: gender.trim(),
        bloodType: bloodType.trim(),
        allergies: allergies.trim(),
      });

      updateStoredFamilyMember(updated);
      void triggerSuccessHaptic();

      if (Platform.OS === 'web') {
        window.alert('Profil anggota keluarga berhasil diperbarui.');
      } else {
        Alert.alert('Berhasil', 'Profil anggota keluarga berhasil diperbarui.');
      }

      router.replace('/family');
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setErrorMessage(
        extractSupabaseErrorMessage(
          err,
          'Gagal memperbarui profil anggota keluarga.'
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Header Soft Gradient dengan Tombol Kembali */}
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
                accessibilityLabel="Kembali"
                onPress={handleCancel}
                style={styles.backIconBtn}
              >
                <Ionicons
                  name="chevron-back"
                  size={20}
                  color={familyColors.primary}
                />
              </Pressable>

              <View style={styles.headerTitleWrap}>
                <Text style={styles.headerTitle}>Edit Profil</Text>
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  {name
                    ? `${name}${accessRoleLabel ? ` • ${accessRoleLabel}` : ''}`
                    : 'Perbarui data anggota keluarga'}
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
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="small" color={familyColors.secondary} />
            <Text style={styles.stateDesc}>Memuat data anggota...</Text>
          </View>
        ) : memberNotFound ? (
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
              Data anggota keluarga yang ingin diubah tidak ditemukan di
              database.
            </Text>
            <Pressable style={styles.primaryCtaBtn} onPress={handleCancel}>
              <Text style={styles.primaryCtaText}>Kembali ke Keluarga</Text>
            </Pressable>
          </View>
        ) : accessDenied ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconWrap}>
              <Ionicons
                name="lock-closed-outline"
                size={24}
                color={familyColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Tidak Memiliki Izin Edit</Text>
            <Text style={styles.stateDesc}>
              Anda hanya dapat mengubah profil dan hubungan keluarga milik Anda
              sendiri. Profil anggota lain hanya dapat diubah oleh pemilik grup.
            </Text>
            <Pressable style={styles.primaryCtaBtn} onPress={handleCancel}>
              <Text style={styles.primaryCtaText}>Kembali ke Keluarga</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.formCard}>
            {errorMessage ? (
              <View style={styles.errorBox}>
                <Ionicons
                  name="alert-circle-outline"
                  size={16}
                  color={familyColors.danger}
                />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            <View style={styles.inputGroup}>
              <View style={styles.inputLabelRow}>
                <Text style={styles.inputLabel}>Nama Lengkap</Text>
                <Text style={styles.requiredStar}>*</Text>
              </View>
              <TextInput
                style={styles.textInput}
                placeholder="Nama Lengkap"
                placeholderTextColor="#8A9BB0"
                value={name}
                onChangeText={setName}
                autoCapitalize="words"
                editable={!isSubmitting}
              />
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.inputLabelRow}>
                <Text style={styles.inputLabel}>
                  Tanggal Lahir (YYYY-MM-DD)
                </Text>
              </View>
              <TextInput
                style={styles.textInput}
                placeholder="Contoh: 1991-02-28"
                placeholderTextColor="#8A9BB0"
                value={birthDate}
                onChangeText={setBirthDate}
                keyboardType="numbers-and-punctuation"
                editable={!isSubmitting}
              />
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.inputLabelRow}>
                <Text style={styles.inputLabel}>Hubungan Keluarga</Text>
                <Text style={styles.requiredStar}>*</Text>
              </View>
              <TextInput
                style={[styles.textInput, { marginBottom: 6 }]}
                placeholder="Contoh: Istri / Anak"
                placeholderTextColor="#8A9BB0"
                value={relationship}
                onChangeText={setRelationship}
                editable={!isSubmitting}
              />
              <View style={styles.chipsContainer}>
                {RELATIONSHIP_OPTIONS.map((option) => {
                  const isSelected = relationship === option;
                  return (
                    <Pressable
                      key={option}
                      accessibilityRole="button"
                      onPress={() => {
                        void triggerSelectionHaptic();
                        setRelationship(option);
                      }}
                      style={[styles.chip, isSelected && styles.chipSelected]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          isSelected && styles.chipTextSelected,
                        ]}
                      >
                        {option}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.inputLabelRow}>
                <Text style={styles.inputLabel}>Kontak Darurat</Text>
                <Text style={styles.optionalLabel}>(Opsional)</Text>
              </View>
              <TextInput
                style={styles.textInput}
                placeholder="Contoh: 0812-3456-7890"
                placeholderTextColor="#8A9BB0"
                value={emergencyContact}
                onChangeText={setEmergencyContact}
                keyboardType="phone-pad"
                editable={!isSubmitting}
              />
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.inputLabelRow}>
                <Text style={styles.inputLabel}>Jenis Kelamin</Text>
                <Text style={styles.optionalLabel}>(Opsional)</Text>
              </View>
              <View style={styles.chipsContainer}>
                {GENDER_OPTIONS.map((opt) => {
                  const isSelected = gender === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      accessibilityRole="button"
                      onPress={() => {
                        void triggerSelectionHaptic();
                        setGender((prev) => (prev === opt.key ? '' : opt.key));
                      }}
                      style={[styles.chip, isSelected && styles.chipSelected]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          isSelected && styles.chipTextSelected,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.inputLabelRow}>
                <Text style={styles.inputLabel}>Golongan Darah</Text>
                <Text style={styles.optionalLabel}>(Opsional)</Text>
              </View>
              <View style={styles.chipsContainer}>
                {BLOOD_TYPES.map((bt) => {
                  const isSelected = bloodType === bt;
                  return (
                    <Pressable
                      key={bt}
                      accessibilityRole="button"
                      onPress={() => {
                        void triggerSelectionHaptic();
                        setBloodType((prev) => (prev === bt ? '' : bt));
                      }}
                      style={[styles.chip, isSelected && styles.chipSelected]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          isSelected && styles.chipTextSelected,
                        ]}
                      >
                        {bt}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.inputLabelRow}>
                <Text style={styles.inputLabel}>Riwayat Alergi</Text>
                <Text style={styles.optionalLabel}>(Opsional)</Text>
              </View>
              <TextInput
                style={styles.textInput}
                placeholder="Contoh: Alergi obat penisilin atau kacang"
                placeholderTextColor="#8A9BB0"
                value={allergies}
                onChangeText={setAllergies}
                editable={!isSubmitting}
              />
            </View>

            <View style={styles.formButtonRow}>
              <Pressable
                accessibilityRole="button"
                style={styles.cancelButton}
                onPress={handleCancel}
                disabled={isSubmitting}
              >
                <Text style={styles.cancelButtonText}>Batal</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                style={[styles.submitButton, isSubmitting && { opacity: 0.65 }]}
                onPress={() => {
                  void handleSubmit();
                }}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitButtonText}>Simpan Perubahan</Text>
                )}
              </Pressable>
            </View>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
