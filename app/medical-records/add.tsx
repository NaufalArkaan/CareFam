import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MedicalRecordForm } from '../../components/medical/MedicalRecordForm';
import { getFamilyMembers } from '../../services/familyService';
import { createMedicalRecord } from '../../services/medicalRecordService';
import {
  medicalColors,
  styles,
} from '../../styles/userMedicalRecords.styles';
import type { FamilyMember } from '../../types';
import {
  triggerLightImpact,
  triggerSuccessHaptic,
} from '../../utils/haptics';

export default function AddMedicalRecordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getFamilyMembers()
      .then((mems) => {
        if (active) setFamilyMembers(mems);
      })
      .finally(() => {
        if (active) setIsLoadingMembers(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/medical-records');
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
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
              <Ionicons
                name="arrow-back"
                size={16}
                color={medicalColors.navy}
              />
              <Text style={styles.headerBackText}>Kembali</Text>
            </Pressable>
          </View>

          <Text style={styles.headerTitle}>Tambah Rekam Medis</Text>
          <Text style={styles.headerSubtitle}>
            Catat pemeriksaan dan unggah lampiran secara privat.
          </Text>
        </LinearGradient>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 28, 36) },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {isLoadingMembers ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={medicalColors.secondary} />
            <Text style={styles.stateDesc}>Memuat daftar anggota keluarga...</Text>
          </View>
        ) : familyMembers.length === 0 ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconCircle}>
              <Ionicons
                name="people-outline"
                size={26}
                color={medicalColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Belum Ada Anggota Keluarga</Text>
            <Text style={styles.stateDesc}>
              Tambahkan profil anggota keluarga terlebih dahulu sebelum mencatat rekam medis.
            </Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => router.push('/family/add')}
            >
              <Text style={styles.primaryBtnText}>Tambah Anggota Keluarga</Text>
            </Pressable>
          </View>
        ) : (
          <MedicalRecordForm
            mode="create"
            familyMembers={familyMembers}
            isSubmitting={isSubmitting}
            uploadStatusText={uploadStatus}
            onCancel={handleBack}
            onSubmit={async ({ values, selectedFile }) => {
              setIsSubmitting(true);
              setUploadStatus(
                selectedFile ? 'Mengunggah lampiran ke storage privat...' : null
              );
              try {
                await createMedicalRecord({
                  family_member_id: values.family_member_id,
                  title: values.title,
                  record_type: values.record_type,
                  record_date: values.record_date,
                  doctor_or_facility: values.doctor_or_facility || null,
                  user_complaints: values.user_complaints || null,
                  diagnosis_notes: values.diagnosis_notes || null,
                  recommendations: values.recommendations || null,
                  file: selectedFile || undefined,
                });

                void triggerSuccessHaptic();
                if (Platform.OS === 'web') {
                  window.alert('Rekam medis berhasil disimpan.');
                } else {
                  Alert.alert('Berhasil', 'Rekam medis berhasil disimpan.');
                }
                router.replace('/medical-records');
              } finally {
                setIsSubmitting(false);
                setUploadStatus(null);
              }
            }}
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
