import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RECORD_TYPE_CONFIG } from '../../components/medical/MedicalRecordForm';
import {
  deleteMedicalRecord,
  getMedicalRecordDetail,
  getMedicalRecordFileUrl,
  isImageAttachment,
  parseMedicalNotes,
} from '../../services/medicalRecordService';
import {
  medicalColors,
  styles,
} from '../../styles/userMedicalRecords.styles';
import type { AdminMedicalRecord } from '../../types/admin';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSuccessHaptic,
} from '../../utils/haptics';

function formatDetailDate(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export default function UserMedicalRecordDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const recordId = id ? String(id).trim() : '';

  const [record, setRecord] = useState<AdminMedicalRecord | null>(null);
  const [signedPreviewUrl, setSignedPreviewUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isFileOpening, setIsFileOpening] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const loadDetail = useCallback(async () => {
    if (!recordId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const data = await getMedicalRecordDetail(recordId);
      setRecord(data);
      if (
        data?.attachment_url &&
        isImageAttachment(data.file_name, data.attachment_mime_type)
      ) {
        const signed = await getMedicalRecordFileUrl(data.attachment_url);
        setSignedPreviewUrl(signed);
      } else {
        setSignedPreviewUrl(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, [recordId]);

  useFocusEffect(
    useCallback(() => {
      void loadDetail();
    }, [loadDetail])
  );

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/medical-records');
    }
  };

  const handleOpenFile = async () => {
    if (!record?.attachment_url || isFileOpening) return;
    setIsFileOpening(true);
    try {
      const signedUrl = await getMedicalRecordFileUrl(record.attachment_url);
      if (!signedUrl) {
        throw new Error(
          'Tautan akses privat tidak dapat dibuat. Pastikan Anda memiliki izin atau berkas sudah terunggah.'
        );
      }

      if (Platform.OS === 'web') {
        window.open(signedUrl, '_blank');
      } else {
        const canOpen = await Linking.canOpenURL(signedUrl);
        if (canOpen) {
          await Linking.openURL(signedUrl);
        } else {
          Alert.alert(
            'Tidak Dapat Membuka',
            'Perangkat tidak menemukan aplikasi pembuka berkas.'
          );
        }
      }
    } catch (err: unknown) {
      void triggerErrorHaptic();
      const msg =
        err instanceof Error ? err.message : 'Gagal mengakses berkas medis.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Gagal Membuka Berkas', msg);
    } finally {
      setIsFileOpening(false);
    }
  };

  const handleDelete = () => {
    if (!record || isDeleting) return;

    const executeDelete = async () => {
      setIsDeleting(true);
      try {
        await deleteMedicalRecord(record.id);
        void triggerSuccessHaptic();
        router.replace('/medical-records');
      } catch (err: unknown) {
        void triggerErrorHaptic();
        const msg =
          err instanceof Error ? err.message : 'Gagal menghapus rekam medis.';
        if (Platform.OS === 'web') window.alert(msg);
        else Alert.alert('Gagal Menghapus', msg);
      } finally {
        setIsDeleting(false);
      }
    };

    if (Platform.OS === 'web') {
      const ok = window.confirm(
        `Hapus rekam medis "${record.title}" beserta lampirannya?`
      );
      if (ok) void executeDelete();
      return;
    }

    Alert.alert(
      'Hapus Rekam Medis',
      `Apakah Anda yakin ingin menghapus "${record.title}"?`,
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

  const typeCfg =
    RECORD_TYPE_CONFIG.find((c) => c.key === record?.record_type) ??
    RECORD_TYPE_CONFIG[RECORD_TYPE_CONFIG.length - 1];
  const parsed = parseMedicalNotes(record?.diagnosis_notes ?? null);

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
              <Ionicons
                name="arrow-back"
                size={16}
                color={medicalColors.navy}
              />
              <Text style={styles.headerBackText}>Kembali</Text>
            </Pressable>
          </View>

          <Text style={styles.headerTitle} numberOfLines={2}>
            {record ? record.title : 'Rincian Rekam Medis'}
          </Text>
          {record ? (
            <Text style={styles.headerSubtitle}>
              {record.patient_name} • {formatDetailDate(record.record_date)}
            </Text>
          ) : null}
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
            <ActivityIndicator size="large" color={medicalColors.secondary} />
            <Text style={styles.stateDesc}>Memuat rincian rekam medis...</Text>
          </View>
        ) : !record ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateTitle}>Berkas Tidak Ditemukan</Text>
            <Text style={styles.stateDesc}>
              Rekam medis tidak tersedia atau tidak berada dalam otorisasi keluarga Anda.
            </Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => router.replace('/medical-records')}
            >
              <Text style={styles.primaryBtnText}>Kembali ke Daftar</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Informasi Dasar */}
            <View style={styles.detailSectionCard}>
              <Text style={styles.detailSectionLabel}>Informasi Pemeriksaan</Text>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Pasien</Text>
                <Text style={styles.detailRowValue}>
                  {record.patient_name} ({record.relationship || 'Keluarga'})
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Kategori</Text>
                <View
                  style={[styles.recordTypePill, { backgroundColor: typeCfg.bg }]}
                >
                  <Text
                    style={[
                      styles.recordTypePillText,
                      { color: typeCfg.color },
                    ]}
                  >
                    {typeCfg.label}
                  </Text>
                </View>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailRowLabel}>Tanggal</Text>
                <Text style={styles.detailRowValue}>
                  {formatDetailDate(record.record_date)}
                </Text>
              </View>
              <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                <Text style={styles.detailRowLabel}>Dokter / Faskes</Text>
                <Text style={styles.detailRowValue}>
                  {record.doctor_or_facility || '-'}
                </Text>
              </View>
            </View>

            {/* Keluhan Pasien */}
            {parsed.userComplaints ? (
              <View style={styles.detailSectionCard}>
                <Text style={styles.detailSectionLabel}>Keluhan Pasien</Text>
                <Text style={styles.detailNoteText}>
                  {parsed.userComplaints}
                </Text>
              </View>
            ) : null}

            {/* Hasil Pemeriksaan & Diagnosis */}
            <View style={styles.detailSectionCard}>
              <Text style={styles.detailSectionLabel}>
                Hasil Pemeriksaan & Diagnosis
              </Text>
              <Text style={styles.detailNoteText}>
                {parsed.clinicalDiagnosis ||
                  'Belum ada catatan diagnosis yang dimasukkan.'}
              </Text>

              {parsed.labMetrics && parsed.labMetrics.length > 0 ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {parsed.labMetrics.map((met, idx) => (
                    <View
                      key={idx}
                      style={{
                        backgroundColor: met.isAbnormal ? '#FEF2F2' : '#EAF7EE',
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 8,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: '700',
                          color: met.isAbnormal ? '#B91C1C' : '#15803D',
                        }}
                      >
                        {met.label}: {met.value}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            {/* Rekomendasi */}
            {parsed.recommendations ? (
              <View style={styles.detailSectionCard}>
                <Text style={styles.detailSectionLabel}>Rekomendasi Medis</Text>
                <Text style={styles.detailNoteText}>
                  {parsed.recommendations}
                </Text>
              </View>
            ) : null}

            {/* Lampiran Medis */}
            <View style={styles.detailSectionCard}>
              <Text style={styles.detailSectionLabel}>Lampiran Dokumen</Text>
              {record.attachment_url ? (
                <View style={{ gap: 10 }}>
                  {signedPreviewUrl ? (
                    <Image
                      source={{ uri: signedPreviewUrl }}
                      style={styles.attachmentPreviewImage}
                      resizeMode="cover"
                    />
                  ) : null}

                  <View style={styles.attachmentFileRow}>
                    <View style={styles.formGroupIcon}>
                      <Ionicons
                        name={
                          isImageAttachment(
                            record.file_name,
                            record.attachment_mime_type
                          )
                            ? 'image-outline'
                            : 'document-text-outline'
                        }
                        size={18}
                        color={medicalColors.secondary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.attachmentFileName} numberOfLines={1}>
                        {record.file_name || 'Berkas Medis'}
                      </Text>
                      <Text style={styles.attachmentFileMeta}>
                        Disimpan di private storage terotorisasi
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    style={styles.primaryBtn}
                    onPress={() => {
                      void handleOpenFile();
                    }}
                    disabled={isFileOpening}
                  >
                    {isFileOpening ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Ionicons
                          name="open-outline"
                          size={16}
                          color="#FFFFFF"
                        />
                        <Text style={styles.primaryBtnText}>
                          Buka Berkas Privat
                        </Text>
                      </>
                    )}
                  </Pressable>
                </View>
              ) : (
                <Text style={styles.detailRowLabel}>
                  Tidak ada lampiran berkas digital.
                </Text>
              )}
            </View>

            {/* Aksi Edit & Hapus */}
            <View style={styles.detailActionRow}>
              <Pressable
                style={styles.editActionBtn}
                onPress={() => {
                  void triggerLightImpact();
                  router.push({
                    pathname: '/medical-records/edit',
                    params: { id: record.id },
                  });
                }}
              >
                <Ionicons
                  name="create-outline"
                  size={17}
                  color={medicalColors.navy}
                />
                <Text style={styles.editActionBtnText}>Edit Berkas</Text>
              </Pressable>

              <Pressable
                style={styles.deleteActionBtn}
                disabled={isDeleting}
                onPress={handleDelete}
              >
                {isDeleting ? (
                  <ActivityIndicator
                    size="small"
                    color={medicalColors.danger}
                  />
                ) : (
                  <>
                    <Ionicons
                      name="trash-outline"
                      size={17}
                      color={medicalColors.danger}
                    />
                    <Text style={styles.deleteActionBtnText}>Hapus</Text>
                  </>
                )}
              </Pressable>
            </View>

            <View style={styles.privacyBox}>
              <Ionicons
                name="lock-closed-outline"
                size={16}
                color={medicalColors.secondary}
              />
              <Text style={styles.privacyText}>
                Dokumen medis ini bersifat privat dan hanya dapat diakses oleh akun keluarga yang berwenang melalui Signed URL berbatas waktu.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}
