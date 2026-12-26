import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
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
import { addStoredFamilyMember } from '../../data/familyMembers';
import {
  addFamilyMemberToDatabase,
  extractSupabaseErrorMessage,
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

export default function AddFamilyMemberScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [name, setName] = useState<string>('');
  const [birthDate, setBirthDate] = useState<string>('');
  const [relationship, setRelationship] = useState<string>('');
  const [emergencyContact, setEmergencyContact] = useState<string>('');
  const [gender, setGender] = useState<string>('');
  const [bloodType, setBloodType] = useState<string>('');
  const [allergies, setAllergies] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const handleCancel = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/family');
    }
  };

  const handleSubmit = async () => {
    if (!name.trim() || !birthDate.trim() || !relationship.trim()) {
      void triggerWarningHaptic();
      setErrorMessage(
        'Nama lengkap, tanggal lahir, dan hubungan keluarga wajib diisi.'
      );
      return;
    }

    const birthValidation = validateBirthDateString(birthDate);
    if (!birthValidation.valid) {
      void triggerWarningHaptic();
      setErrorMessage(
        birthValidation.error ||
          'Format tanggal lahir harus YYYY-MM-DD (contoh: 1990-05-14).'
      );
      return;
    }

    if (emergencyContact.trim().length > 25) {
      void triggerWarningHaptic();
      setErrorMessage('Nomor kontak darurat maksimal 25 karakter.');
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const savedMember = await addFamilyMemberToDatabase({
        name: name.trim(),
        birthDate: birthDate.trim(),
        relationship: relationship.trim(),
        emergencyContact: emergencyContact.trim() || undefined,
        gender: gender || undefined,
        bloodType: bloodType || undefined,
        allergies: allergies.trim() || undefined,
      });

      addStoredFamilyMember(savedMember);
      void triggerSuccessHaptic();

      if (Platform.OS === 'web') {
        window.alert(`"${savedMember.name}" berhasil ditambahkan.`);
      } else {
        Alert.alert(
          'Berhasil',
          `"${savedMember.name}" berhasil ditambahkan ke Keluarga Saya.`
        );
      }

      router.replace('/family');
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setErrorMessage(
        extractSupabaseErrorMessage(
          err,
          'Gagal menyimpan anggota keluarga ke database.'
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
                <Text style={styles.headerTitle}>Tambah Anggota</Text>
                <Text style={styles.headerSubtitle}>
                  Daftarkan profil kesehatan anggota keluarga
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
              placeholder="Contoh: Siti Rahma"
              placeholderTextColor="#8A9BB0"
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
              editable={!isSubmitting}
            />
          </View>

          <View style={styles.inputGroup}>
            <View style={styles.inputLabelRow}>
              <Text style={styles.inputLabel}>Tanggal Lahir (YYYY-MM-DD)</Text>
              <Text style={styles.requiredStar}>*</Text>
            </View>
            <TextInput
              style={styles.textInput}
              placeholder="Contoh: 1984-08-20"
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
                <Text style={styles.submitButtonText}>Simpan Anggota</Text>
              )}
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
