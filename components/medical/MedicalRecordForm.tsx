import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  formatFileSizeLabel,
  getMedicalRecordFileUrl,
  isImageAttachment,
  pickMedicalDocumentFile,
  pickMedicalPhotoFromCamera,
  pickMedicalPhotoFromGallery,
} from '../../services/medicalRecordService';
import {
  medicalColors,
  styles,
} from '../../styles/userMedicalRecords.styles';
import type { FamilyMember } from '../../types';
import type {
  RecordType,
  SelectedMedicalAttachment,
} from '../../types/admin';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSelectionHaptic,
} from '../../utils/haptics';

export interface MedicalRecordFormValues {
  family_member_id: string;
  title: string;
  record_type: RecordType;
  record_date: string;
  doctor_or_facility: string;
  user_complaints: string;
  diagnosis_notes: string;
  recommendations: string;
}

export interface MedicalRecordFormProps {
  mode: 'create' | 'edit';
  familyMembers: readonly FamilyMember[];
  initialValues?: Partial<MedicalRecordFormValues>;
  existingAttachmentUrl?: string | null;
  existingAttachmentName?: string;
  existingAttachmentMime?: string | null;
  existingAttachmentSize?: number | null;
  isSubmitting: boolean;
  uploadStatusText?: string | null;
  onCancel: () => void;
  onSubmit: (payload: {
    values: MedicalRecordFormValues;
    selectedFile: SelectedMedicalAttachment | null;
    removeExistingAttachment: boolean;
  }) => Promise<void>;
}

export const RECORD_TYPE_CONFIG: ReadonlyArray<{
  key: RecordType;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  bg: string;
  color: string;
}> = [
  {
    key: 'lab_result',
    label: 'Hasil Lab',
    icon: 'flask-outline',
    bg: '#F3EEFD',
    color: '#7C3AED',
  },
  {
    key: 'prescription',
    label: 'Resep Obat',
    icon: 'medkit-outline',
    bg: '#FFF4E5',
    color: '#D97706',
  },
  {
    key: 'diagnosis',
    label: 'Diagnosis',
    icon: 'pulse-outline',
    bg: '#E6FAF5',
    color: '#0D9488',
  },
  {
    key: 'vaccine',
    label: 'Vaksin',
    icon: 'shield-checkmark-outline',
    bg: '#E8F2FD',
    color: '#2563EB',
  },
  {
    key: 'checkup',
    label: 'Check-up',
    icon: 'clipboard-outline',
    bg: '#EEF2FF',
    color: '#4F46E5',
  },
  {
    key: 'other',
    label: 'Lainnya',
    icon: 'document-text-outline',
    bg: '#F1F5F9',
    color: '#475569',
  },
];

const WEEKDAY_HEADERS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;
const MONTH_NAMES = [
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
] as const;

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateIndonesian(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  );
  return `${date.getDate()} ${MONTH_NAMES[date.getMonth()] ?? ''} ${date.getFullYear()}`;
}

export const MedicalRecordForm: React.FC<MedicalRecordFormProps> = ({
  mode,
  familyMembers,
  initialValues,
  existingAttachmentUrl = null,
  existingAttachmentName,
  existingAttachmentMime = null,
  existingAttachmentSize = null,
  isSubmitting,
  uploadStatusText = null,
  onCancel,
  onSubmit,
}) => {
  const todayStr = toLocalDateStr(new Date());

  const [familyMemberId, setFamilyMemberId] = useState<string>(
    initialValues?.family_member_id || familyMembers[0]?.id || ''
  );
  const [title, setTitle] = useState<string>(initialValues?.title || '');
  const [recordType, setRecordType] = useState<RecordType>(
    initialValues?.record_type || 'lab_result'
  );
  const [recordDate, setRecordDate] = useState<string>(
    initialValues?.record_date || todayStr
  );
  const [doctorOrFacility, setDoctorOrFacility] = useState<string>(
    initialValues?.doctor_or_facility || ''
  );
  const [userComplaints, setUserComplaints] = useState<string>(
    initialValues?.user_complaints || ''
  );
  const [diagnosisNotes, setDiagnosisNotes] = useState<string>(
    initialValues?.diagnosis_notes || ''
  );
  const [recommendations, setRecommendations] = useState<string>(
    initialValues?.recommendations || ''
  );

  const [selectedFile, setSelectedFile] =
    useState<SelectedMedicalAttachment | null>(null);
  const [removeExisting, setRemoveExisting] = useState<boolean>(false);
  const [existingSignedPreview, setExistingSignedPreview] = useState<
    string | null
  >(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPickerBusy, setIsPickerBusy] = useState<boolean>(false);

  // Date Picker Modal
  const [isDateModalOpen, setIsDateModalOpen] = useState<boolean>(false);
  const [calendarYear, setCalendarYear] = useState<number>(() => {
    const d = new Date(recordDate || todayStr);
    return Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
  });
  const [calendarMonth, setCalendarMonth] = useState<number>(() => {
    const d = new Date(recordDate || todayStr);
    return Number.isNaN(d.getTime()) ? new Date().getMonth() : d.getMonth();
  });

  useEffect(() => {
    if (!familyMemberId && familyMembers.length > 0) {
      setFamilyMemberId(familyMembers[0].id);
    }
  }, [familyMembers, familyMemberId]);

  useEffect(() => {
    let active = true;
    async function loadExistingPreview() {
      if (
        existingAttachmentUrl &&
        !removeExisting &&
        !selectedFile &&
        isImageAttachment(existingAttachmentName, existingAttachmentMime)
      ) {
        const signed = await getMedicalRecordFileUrl(existingAttachmentUrl);
        if (active) setExistingSignedPreview(signed);
      } else if (active) {
        setExistingSignedPreview(null);
      }
    }
    void loadExistingPreview();
    return () => {
      active = false;
    };
  }, [
    existingAttachmentUrl,
    existingAttachmentName,
    existingAttachmentMime,
    removeExisting,
    selectedFile,
  ]);

  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(calendarYear, calendarMonth, 1).getDay();
    const totalDays = new Date(calendarYear, calendarMonth + 1, 0).getDate();
    const cells: Array<string | null> = [];
    for (let i = 0; i < firstDayOfMonth; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= totalDays; day++) {
      cells.push(toLocalDateStr(new Date(calendarYear, calendarMonth, day)));
    }
    return cells;
  }, [calendarYear, calendarMonth]);

  const shiftCalendarMonth = (delta: number) => {
    const next = new Date(calendarYear, calendarMonth + delta, 1);
    setCalendarYear(next.getFullYear());
    setCalendarMonth(next.getMonth());
  };

  const handlePickFrom = async (source: 'camera' | 'gallery' | 'document') => {
    if (isPickerBusy || isSubmitting) return;
    setErrorMessage(null);
    setIsPickerBusy(true);
    void triggerLightImpact();

    try {
      const picked =
        source === 'camera'
          ? await pickMedicalPhotoFromCamera()
          : source === 'gallery'
          ? await pickMedicalPhotoFromGallery()
          : await pickMedicalDocumentFile();

      if (picked) {
        setSelectedFile(picked);
        setRemoveExisting(false);
      }
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Gagal memilih lampiran medis dari perangkat.'
      );
    } finally {
      setIsPickerBusy(false);
    }
  };

  const handleViewAttachment = async () => {
    const targetUri = selectedFile?.uri
      ? selectedFile.uri
      : existingAttachmentUrl && !removeExisting
      ? await getMedicalRecordFileUrl(existingAttachmentUrl)
      : null;

    if (!targetUri) {
      setErrorMessage('Pratinjau dokumen tidak tersedia saat ini.');
      return;
    }

    try {
      if (Platform.OS === 'web') {
        window.open(targetUri, '_blank');
      } else {
        const supported = await Linking.canOpenURL(targetUri);
        if (supported) {
          await Linking.openURL(targetUri);
        } else {
          Alert.alert(
            'Pratinjau Tersedia',
            'Berkas terlampir siap diunggah/dibuka dengan aplikasi pembaca PDF atau galeri.'
          );
        }
      }
    } catch {
      setErrorMessage('Gagal membuka berkas lampiran.');
    }
  };

  const handleRemoveAttachment = () => {
    void triggerSelectionHaptic();
    if (selectedFile) {
      setSelectedFile(null);
      return;
    }
    if (existingAttachmentUrl && !removeExisting) {
      setRemoveExisting(true);
    }
  };

  const handleFormSubmit = async () => {
    if (isSubmitting) return;
    setErrorMessage(null);

    if (!familyMemberId) {
      void triggerErrorHaptic();
      setErrorMessage('Pilih anggota keluarga terlebih dahulu.');
      return;
    }
    if (!title.trim()) {
      void triggerErrorHaptic();
      setErrorMessage('Judul pemeriksaan atau dokumen wajib diisi.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) {
      void triggerErrorHaptic();
      setErrorMessage('Pilih tanggal pemeriksaan yang valid.');
      return;
    }
    if (recordDate > todayStr) {
      void triggerErrorHaptic();
      setErrorMessage('Tanggal pemeriksaan tidak boleh di masa depan.');
      return;
    }

    try {
      await onSubmit({
        values: {
          family_member_id: familyMemberId,
          title: title.trim(),
          record_type: recordType,
          record_date: recordDate,
          doctor_or_facility: doctorOrFacility.trim(),
          user_complaints: userComplaints.trim(),
          diagnosis_notes: diagnosisNotes.trim(),
          recommendations: recommendations.trim(),
        },
        selectedFile,
        removeExistingAttachment: removeExisting,
      });
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan data rekam medis.'
      );
    }
  };

  const hasExistingVisible =
    Boolean(existingAttachmentUrl) && !removeExisting && !selectedFile;
  const activeAttachmentName = selectedFile
    ? selectedFile.name
    : hasExistingVisible
    ? existingAttachmentName || 'Lampiran Tersimpan'
    : null;
  const activeAttachmentIsImage = selectedFile
    ? isImageAttachment(selectedFile.name, selectedFile.type)
    : hasExistingVisible
    ? isImageAttachment(existingAttachmentName, existingAttachmentMime)
    : false;
  const activePreviewUri = selectedFile
    ? selectedFile.uri
    : hasExistingVisible
    ? existingSignedPreview
    : null;

  return (
    <View style={{ gap: 14 }}>
      {errorMessage ? (
        <View style={styles.errorBanner}>
          <Ionicons
            name="alert-circle"
            size={18}
            color={medicalColors.danger}
          />
          <Text style={styles.errorBannerText}>{errorMessage}</Text>
        </View>
      ) : null}

      {/* Kelompok 1: Informasi Dasar */}
      <View style={styles.formGroupCard}>
        <View style={styles.formGroupHeader}>
          <View style={styles.formGroupIcon}>
            <Ionicons
              name="document-text-outline"
              size={17}
              color={medicalColors.secondary}
            />
          </View>
          <Text style={styles.formGroupTitle}>Informasi Pemeriksaan</Text>
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>
            Anggota Keluarga <Text style={styles.requiredMark}>*</Text>
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
          >
            {familyMembers.map((member) => {
              const selected = familyMemberId === member.id;
              return (
                <Pressable
                  key={member.id}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => {
                    void triggerSelectionHaptic();
                    setFamilyMemberId(member.id);
                  }}
                >
                  <Ionicons
                    name="person-outline"
                    size={13}
                    color={selected ? '#FFFFFF' : medicalColors.muted}
                  />
                  <Text
                    style={[
                      styles.chipText,
                      selected && styles.chipTextSelected,
                    ]}
                  >
                    {member.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>
            Judul Pemeriksaan <Text style={styles.requiredMark}>*</Text>
          </Text>
          <TextInput
            style={styles.textInput}
            placeholder="Misal: Cek Darah Lengkap"
            placeholderTextColor={medicalColors.mutedLight}
            value={title}
            onChangeText={setTitle}
          />
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>
            Kategori <Text style={styles.requiredMark}>*</Text>
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {RECORD_TYPE_CONFIG.map((cfg) => {
              const selected = recordType === cfg.key;
              return (
                <Pressable
                  key={cfg.key}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => {
                    void triggerSelectionHaptic();
                    setRecordType(cfg.key);
                  }}
                >
                  <Ionicons
                    name={cfg.icon}
                    size={14}
                    color={selected ? '#FFFFFF' : cfg.color}
                  />
                  <Text
                    style={[
                      styles.chipText,
                      selected && styles.chipTextSelected,
                    ]}
                  >
                    {cfg.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>
            Tanggal Pemeriksaan <Text style={styles.requiredMark}>*</Text>
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih tanggal pemeriksaan"
            style={styles.dateSelectorBtn}
            onPress={() => {
              void triggerLightImpact();
              setIsDateModalOpen(true);
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons
                name="calendar-outline"
                size={18}
                color={medicalColors.secondary}
              />
              <Text style={styles.dateSelectorText}>
                {formatDateIndonesian(recordDate)}
              </Text>
            </View>
            <Ionicons
              name="chevron-down"
              size={16}
              color={medicalColors.muted}
            />
          </Pressable>
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>Dokter atau Fasilitas</Text>
          <TextInput
            style={styles.textInput}
            placeholder="Nama dokter atau klinik/RS"
            placeholderTextColor={medicalColors.mutedLight}
            value={doctorOrFacility}
            onChangeText={setDoctorOrFacility}
          />
        </View>
      </View>

      {/* Kelompok 2: Catatan Klinis */}
      <View style={styles.formGroupCard}>
        <View style={styles.formGroupHeader}>
          <View style={styles.formGroupIcon}>
            <Ionicons
              name="medkit-outline"
              size={17}
              color={medicalColors.secondary}
            />
          </View>
          <Text style={styles.formGroupTitle}>Catatan Klinis</Text>
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>Keluhan Pasien</Text>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            placeholder="Gejala yang dirasakan sebelum pemeriksaan"
            placeholderTextColor={medicalColors.mutedLight}
            value={userComplaints}
            onChangeText={setUserComplaints}
            multiline
          />
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>Hasil & Diagnosis</Text>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            placeholder="Ringkasan hasil lab atau diagnosis dokter"
            placeholderTextColor={medicalColors.mutedLight}
            value={diagnosisNotes}
            onChangeText={setDiagnosisNotes}
            multiline
          />
        </View>

        <View style={styles.inputBlock}>
          <Text style={styles.inputLabel}>Rekomendasi Medis</Text>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            placeholder="Resep obat atau rencana kontrol berikutnya"
            placeholderTextColor={medicalColors.mutedLight}
            value={recommendations}
            onChangeText={setRecommendations}
            multiline
          />
        </View>
      </View>

      {/* Kelompok 3: Lampiran Medis */}
      <View style={styles.formGroupCard}>
        <View style={styles.formGroupHeader}>
          <View style={styles.formGroupIcon}>
            <Ionicons
              name="attach-outline"
              size={17}
              color={medicalColors.secondary}
            />
          </View>
          <Text style={styles.formGroupTitle}>Lampiran Medis (Privat)</Text>
        </View>

        <View style={styles.pickerActionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ambil foto dengan kamera"
            style={styles.pickerSourceBtn}
            disabled={isPickerBusy || isSubmitting}
            onPress={() => {
              void handlePickFrom('camera');
            }}
          >
            <Ionicons
              name="camera-outline"
              size={20}
              color={medicalColors.secondary}
            />
            <Text style={styles.pickerSourceLabel}>Kamera</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih foto dari galeri"
            style={styles.pickerSourceBtn}
            disabled={isPickerBusy || isSubmitting}
            onPress={() => {
              void handlePickFrom('gallery');
            }}
          >
            <Ionicons
              name="images-outline"
              size={20}
              color={medicalColors.secondary}
            />
            <Text style={styles.pickerSourceLabel}>Galeri</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih dokumen PDF"
            style={styles.pickerSourceBtn}
            disabled={isPickerBusy || isSubmitting}
            onPress={() => {
              void handlePickFrom('document');
            }}
          >
            <Ionicons
              name="document-attach-outline"
              size={20}
              color={medicalColors.secondary}
            />
            <Text style={styles.pickerSourceLabel}>Dokumen</Text>
          </Pressable>
        </View>

        {isPickerBusy ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={medicalColors.secondary} />
            <Text style={styles.attachmentFileMeta}>Memproses berkas...</Text>
          </View>
        ) : null}

        {activeAttachmentName ? (
          <View style={styles.attachmentPreviewCard}>
            {activeAttachmentIsImage && activePreviewUri ? (
              <Image
                source={{ uri: activePreviewUri }}
                style={styles.attachmentPreviewImage}
                resizeMode="cover"
              />
            ) : null}

            <View style={styles.attachmentFileRow}>
              <View style={styles.formGroupIcon}>
                <Ionicons
                  name={
                    activeAttachmentIsImage
                      ? 'image-outline'
                      : 'document-text-outline'
                  }
                  size={18}
                  color={medicalColors.secondary}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.attachmentFileName} numberOfLines={1}>
                  {activeAttachmentName}
                </Text>
                <Text style={styles.attachmentFileMeta}>
                  {selectedFile
                    ? `Siap diunggah • ${formatFileSizeLabel(selectedFile.size)}`
                    : `Tersimpan privat${
                        existingAttachmentSize
                          ? ` • ${formatFileSizeLabel(existingAttachmentSize)}`
                          : ''
                      }`}
                </Text>
              </View>
            </View>

            <View style={styles.attachmentActionRow}>
              <Pressable
                style={styles.smallSecondaryBtn}
                onPress={() => {
                  void handleViewAttachment();
                }}
              >
                <Ionicons
                  name="eye-outline"
                  size={15}
                  color={medicalColors.navy}
                />
                <Text style={styles.smallSecondaryBtnText}>Lihat</Text>
              </Pressable>

              <Pressable
                style={styles.smallSecondaryBtn}
                onPress={() => {
                  void handlePickFrom('document');
                }}
              >
                <Ionicons
                  name="swap-horizontal-outline"
                  size={15}
                  color={medicalColors.navy}
                />
                <Text style={styles.smallSecondaryBtnText}>Ganti</Text>
              </Pressable>

              <Pressable
                style={[
                  styles.smallSecondaryBtn,
                  { backgroundColor: medicalColors.dangerBg },
                ]}
                onPress={handleRemoveAttachment}
              >
                <Ionicons
                  name="trash-outline"
                  size={15}
                  color={medicalColors.danger}
                />
                <Text
                  style={[
                    styles.smallSecondaryBtnText,
                    { color: medicalColors.danger },
                  ]}
                >
                  Hapus
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {uploadStatusText ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={medicalColors.secondary} />
            <Text style={styles.attachmentFileMeta}>{uploadStatusText}</Text>
          </View>
        ) : null}
      </View>

      {/* Tombol Aksi */}
      <View style={styles.formFooterRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Batal"
          style={styles.cancelBtn}
          onPress={onCancel}
          disabled={isSubmitting}
        >
          <Text style={styles.cancelBtnText}>Batal</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            mode === 'edit' ? 'Simpan Perubahan' : 'Simpan Rekam Medis'
          }
          style={[styles.submitBtn, isSubmitting && { opacity: 0.65 }]}
          onPress={() => {
            void handleFormSubmit();
          }}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
              <Text style={styles.submitBtnText}>
                {mode === 'edit' ? 'Simpan Perubahan' : 'Simpan Rekam Medis'}
              </Text>
            </>
          )}
        </Pressable>
      </View>

      {/* Modal Kalender Pemilih Tanggal */}
      <Modal
        visible={isDateModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsDateModalOpen(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setIsDateModalOpen(false)}
        >
          <Pressable
            style={styles.calendarModalCard}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.calendarHeaderRow}>
              <Pressable
                style={{ padding: 6 }}
                onPress={() => shiftCalendarMonth(-1)}
              >
                <Ionicons
                  name="chevron-back"
                  size={20}
                  color={medicalColors.navy}
                />
              </Pressable>
              <Text style={styles.calendarMonthTitle}>
                {MONTH_NAMES[calendarMonth]} {calendarYear}
              </Text>
              <Pressable
                style={{ padding: 6 }}
                onPress={() => shiftCalendarMonth(1)}
              >
                <Ionicons
                  name="chevron-forward"
                  size={20}
                  color={medicalColors.navy}
                />
              </Pressable>
            </View>

            <View style={styles.calendarGrid}>
              {WEEKDAY_HEADERS.map((h) => (
                <View key={h} style={styles.calendarCell}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color: medicalColors.mutedLight,
                    }}
                  >
                    {h}
                  </Text>
                </View>
              ))}
              {calendarDays.map((dayStr, index) => {
                if (!dayStr) {
                  return (
                    <View key={`empty-${index}`} style={styles.calendarCell} />
                  );
                }
                const isSelected = dayStr === recordDate;
                const isFuture = dayStr > todayStr;
                const dayNumber = Number(dayStr.slice(-2));
                return (
                  <Pressable
                    key={dayStr}
                    disabled={isFuture}
                    style={[
                      styles.calendarCell,
                      isSelected && styles.calendarCellSelected,
                      isFuture && styles.calendarCellDisabled,
                    ]}
                    onPress={() => {
                      void triggerSelectionHaptic();
                      setRecordDate(dayStr);
                      setIsDateModalOpen(false);
                    }}
                  >
                    <Text
                      style={[
                        styles.calendarCellText,
                        isSelected && styles.calendarCellTextSelected,
                      ]}
                    >
                      {dayNumber}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              style={[styles.cancelBtn, { flex: 0, paddingVertical: 10 }]}
              onPress={() => setIsDateModalOpen(false)}
            >
              <Text style={styles.cancelBtnText}>Tutup</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
};
