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
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MedicalRecordForm } from '../../components/medical/MedicalRecordForm';
import { getFamilyMembers } from '../../services/familyService';
import {
  getMedicalRecordDetail,
  parseMedicalNotes,
  updateMedicalRecord,
} from '../../services/medicalRecordService';
import {
  medicalColors,
  styles,
} from '../../styles/userMedicalRecords.styles';
import type { FamilyMember } from '../../types';
import type { AdminMedicalRecord } from '../../types/admin';
import {
  triggerLightImpact,
  triggerSuccessHaptic,
} from '../../utils/haptics';

export default function EditMedicalRecordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const recordId = id ? String(id).trim() : '';

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [record, setRecord] = useState<AdminMedicalRecord | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      try {
        const [members, detail] = await Promise.all([
          getFamilyMembers(),
          recordId ? getMedicalRecordDetail(recordId) : Promise.resolve(null),
        ]);
        if (active) {
          setFamilyMembers(members);
          setRecord(detail);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, [recordId]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else if (recordId) {
      router.replace({
        pathname: '/medical-records/[id]',
        params: { id: recordId },
      });
    } else {
      router.replace('/medical-records');
    }
  };

  const parsed = parseMedicalNotes(record?.diagnosis_notes ?? null);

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

          <Text style={styles.headerTitle}>Edit Rekam Medis</Text>
          <Text style={styles.headerSubtitle}>
            Perbarui catatan medis dan lampiran berkas.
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
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={medicalColors.secondary} />
            <Text style={styles.stateDesc}>Memuat data rekam medis...</Text>
          </View>
        ) : !record ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateTitle}>Rekam Medis Tidak Ditemukan</Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => router.replace('/medical-records')}
            >
              <Text style={styles.primaryBtnText}>Kembali ke Daftar</Text>
            </Pressable>
          </View>
        ) : (
          <MedicalRecordForm
            mode="edit"
            familyMembers={familyMembers}
            initialValues={{
              family_member_id: record.family_member_id,
              title: record.title,
              record_type: record.record_type,
              record_date: record.record_date,
              doctor_or_facility: record.doctor_or_facility || '',
              user_complaints: parsed.userComplaints || '',
              diagnosis_notes: parsed.clinicalDiagnosis || '',
              recommendations: parsed.recommendations || '',
            }}
            existingAttachmentUrl={record.attachment_url}
            existingAttachmentName={record.file_name}
            existingAttachmentMime={record.attachment_mime_type}
            existingAttachmentSize={record.attachment_size_bytes}
            isSubmitting={isSubmitting}
            uploadStatusText={uploadStatus}
            onCancel={handleBack}
            onSubmit={async ({
              values,
              selectedFile,
              removeExistingAttachment,
            }) => {
              setIsSubmitting(true);
              setUploadStatus(
                selectedFile ? 'Mengunggah lampiran baru...' : null
              );
              try {
                await updateMedicalRecord(record.id, {
                  family_member_id: values.family_member_id,
                  title: values.title,
                  record_type: values.record_type,
                  record_date: values.record_date,
                  doctor_or_facility: values.doctor_or_facility || null,
                  user_complaints: values.user_complaints || null,
                  diagnosis_notes: values.diagnosis_notes || null,
                  recommendations: values.recommendations || null,
                  file: selectedFile,
                  removeExistingAttachment,
                });

                void triggerSuccessHaptic();
                if (Platform.OS === 'web') {
                  window.alert('Perubahan rekam medis berhasil disimpan.');
                } else {
                  Alert.alert(
                    'Berhasil',
                    'Perubahan rekam medis berhasil disimpan.'
                  );
                }
                router.replace({
                  pathname: '/medical-records/[id]',
                  params: { id: record.id },
                });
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
