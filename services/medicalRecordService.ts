import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { getSystemSettings } from './systemSettingsService';
import {
  AdminMedicalRecord,
  CreateMedicalRecordParams,
  MedicalRecordQueryOptions,
  MedicalRecordQueryResult,
  ParsedMedicalNotes,
  RecordType,
  SelectedMedicalAttachment,
  UpdateMedicalRecordParams,
} from '../types/admin';

const MEDICAL_BUCKET = 'medical-records';
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
const ALLOWED_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp']);

const medicalRecordSubscribers = new Set<() => void>();

export function subscribeMedicalRecords(listener: () => void): () => void {
  medicalRecordSubscribers.add(listener);
  return () => {
    medicalRecordSubscribers.delete(listener);
  };
}

function notifyMedicalRecordSubscribers(): void {
  medicalRecordSubscribers.forEach((listener) => {
    try {
      listener();
    } catch {
      // Abaikan kegagalan listener individual
    }
  });
}

// =============================================================================
// PARSER & FORMATTER CATATAN MEDIS
// =============================================================================

export function formatMedicalNotes(params: {
  user_complaints?: string | null;
  diagnosis_notes?: string | null;
  recommendations?: string | null;
}): string {
  const parts: string[] = [];

  if (params.user_complaints && params.user_complaints.trim().length > 0) {
    parts.push(`[KELUHAN PASIEN]\n${params.user_complaints.trim()}`);
  }

  if (params.diagnosis_notes && params.diagnosis_notes.trim().length > 0) {
    parts.push(
      `[HASIL PEMERIKSAAN & DIAGNOSIS]\n${params.diagnosis_notes.trim()}`
    );
  }

  if (params.recommendations && params.recommendations.trim().length > 0) {
    parts.push(`[REKOMENDASI MEDIS]\n${params.recommendations.trim()}`);
  }

  return parts.join('\n\n');
}

export function parseMedicalNotes(rawNotes: string | null): ParsedMedicalNotes {
  if (!rawNotes || rawNotes.trim().length === 0) {
    return {
      userComplaints: null,
      clinicalDiagnosis: null,
      recommendations: null,
      labMetrics: [],
    };
  }

  let userComplaints: string | null = null;
  let clinicalDiagnosis: string | null = null;
  let recommendations: string | null = null;

  const hasUserTag = rawNotes.includes('[KELUHAN PASIEN]');
  const hasDiagTag = rawNotes.includes('[HASIL PEMERIKSAAN & DIAGNOSIS]');
  const hasRecTag = rawNotes.includes('[REKOMENDASI MEDIS]');

  if (hasUserTag || hasDiagTag || hasRecTag) {
    if (hasUserTag) {
      const start =
        rawNotes.indexOf('[KELUHAN PASIEN]') + '[KELUHAN PASIEN]'.length;
      const endDiag = hasDiagTag
        ? rawNotes.indexOf('[HASIL PEMERIKSAAN & DIAGNOSIS]')
        : rawNotes.length;
      const endRec = hasRecTag
        ? rawNotes.indexOf('[REKOMENDASI MEDIS]')
        : rawNotes.length;
      const end = Math.min(
        endDiag > start ? endDiag : rawNotes.length,
        endRec > start ? endRec : rawNotes.length
      );
      userComplaints = rawNotes.substring(start, end).trim() || null;
    }

    if (hasDiagTag) {
      const start =
        rawNotes.indexOf('[HASIL PEMERIKSAAN & DIAGNOSIS]') +
        '[HASIL PEMERIKSAAN & DIAGNOSIS]'.length;
      const end = hasRecTag
        ? rawNotes.indexOf('[REKOMENDASI MEDIS]')
        : rawNotes.length;
      clinicalDiagnosis = rawNotes.substring(start, end).trim() || null;
    }

    if (hasRecTag) {
      const start =
        rawNotes.indexOf('[REKOMENDASI MEDIS]') + '[REKOMENDASI MEDIS]'.length;
      recommendations = rawNotes.substring(start).trim() || null;
    }
  } else {
    clinicalDiagnosis = rawNotes.trim();
  }

  const labMetrics: Array<{
    label: string;
    value: string;
    isAbnormal?: boolean;
  }> = [];
  const textToScan = `${clinicalDiagnosis || ''} ${rawNotes || ''}`;

  const metricRegex =
    /(Kolesterol\s*Total|Trigliserida|Glukosa\s*(?:Darah\s*)?Puasa|Tekanan\s*Darah|TD|Asam\s*Urat|Hemoglobin|Hb|Leukosit|Trombosit)\s*[:=]\s*([0-9\/\.]+\s*(?:mg\/dL|mmHg|g\/dL|ribu\/µL|%|mmol\/L)?(?:\s*\([^)]+\))?)/gi;
  let match: RegExpExecArray | null;
  while ((match = metricRegex.exec(textToScan)) !== null) {
    const label = match[1].trim();
    const value = match[2].trim();
    const isAbnormal =
      value.toLowerCase().includes('tinggi') ||
      value.toLowerCase().includes('borderline') ||
      value.toLowerCase().includes('rendah');
    labMetrics.push({ label, value, isAbnormal });
  }

  return {
    userComplaints,
    clinicalDiagnosis,
    recommendations,
    labMetrics,
  };
}

// =============================================================================
// FALLBACK DATA STORE LOKAL (Hanya untuk Demo Admin jika DB kosong)
// =============================================================================
export const FALLBACK_MEDICAL_RECORDS: AdminMedicalRecord[] = [
  {
    id: 'med-rec-001',
    family_member_id: 'fam-mem-001',
    patient_name: 'Aditya Kusuma',
    relationship: 'Kepala Keluarga',
    family_name: 'Keluarga Kusuma',
    account_owner: 'aditya.kusuma@email.com',
    title: 'Pemeriksaan Darah Lengkap & Profil Lipid',
    record_type: 'lab_result',
    doctor_or_facility: 'Laboratorium Klinik Prodia',
    record_date: '2026-11-23',
    diagnosis_notes:
      '[HASIL PEMERIKSAAN & DIAGNOSIS]\nKolesterol Total: 218 mg/dL (Borderline tinggi). Trigliserida: 142 mg/dL (Normal). Glukosa Darah Puasa: 94 mg/dL (Normal).',
    attachment_url: null,
    created_at: '2026-11-23T08:30:00Z',
    updated_at: '2026-11-23T08:30:00Z',
  },
];

let localRecordsStore: AdminMedicalRecord[] = [];

export function extractFileName(attachmentUrl: string | null): string | undefined {
  if (!attachmentUrl) return undefined;
  try {
    const cleanUrl = attachmentUrl.split('?')[0];
    const parts = cleanUrl.split('/');
    const raw = parts[parts.length - 1] || 'dokumen';
    return decodeURIComponent(raw);
  } catch {
    return 'dokumen';
  }
}

export function isImageAttachment(
  fileName?: string | null,
  mimeType?: string | null
): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('image/')) {
    return true;
  }
  const ext = (fileName ?? '').split('.').pop()?.toLowerCase() ?? '';
  return ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'webp';
}

export function formatFileSizeLabel(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return 'Ukuran tidak diketahui';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileExtension(name: string, mimeType?: string): string {
  const fromName = name.split('.').pop()?.toLowerCase().trim() ?? '';
  if (ALLOWED_EXTENSIONS.has(fromName)) {
    return fromName;
  }
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpg';
  return fromName;
}

function inferMimeType(name: string, rawMime?: string): string {
  const cleanMime = rawMime?.trim().toLowerCase() ?? '';
  if (ALLOWED_MIME_TYPES.has(cleanMime)) {
    return cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
  }
  const ext = getFileExtension(name, cleanMime);
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

async function validateAttachmentFile(
  candidate: SelectedMedicalAttachment
): Promise<SelectedMedicalAttachment> {
  const ext = getFileExtension(candidate.name, candidate.type);
  const mime = inferMimeType(candidate.name, candidate.type);

  if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIME_TYPES.has(mime)) {
    throw new Error(
      'Format file tidak didukung. Gunakan foto (JPG, PNG, WEBP) atau dokumen PDF.'
    );
  }

  let resolvedSize = candidate.size;
  if (!resolvedSize || resolvedSize <= 0) {
    try {
      const resp = await fetch(candidate.uri);
      const blob = await resp.blob();
      resolvedSize = blob.size;
    } catch {
      resolvedSize = 0;
    }
  }

  const { settings } = await getSystemSettings();
  const maxBytes = settings.maxAttachmentMb * 1024 * 1024;
  if (resolvedSize > maxBytes) {
    throw new Error(
      `Ukuran file (${formatFileSizeLabel(resolvedSize)}) melebihi batas maksimal ${settings.maxAttachmentMb} MB.`
    );
  }

  const safeName = candidate.name.includes('.')
    ? candidate.name
    : `${candidate.name}.${ext || 'jpg'}`;

  return {
    ...candidate,
    name: safeName,
    type: mime,
    size: resolvedSize,
  };
}

/**
 * Mengambil foto dokumen medis langsung melalui Kamera perangkat (Android/iOS/Web).
 */
export async function pickMedicalPhotoFromCamera(): Promise<SelectedMedicalAttachment | null> {
  if (Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new Error(
        'Izin kamera ditolak. Aktifkan izin kamera pada Pengaturan perangkat untuk memotret dokumen medis.'
      );
    }
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 0.85,
    allowsEditing: false,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const asset = result.assets[0];
  const fileName =
    asset.fileName?.trim() || `foto_medis_${Date.now()}.jpg`;

  return validateAttachmentFile({
    name: fileName,
    size: asset.fileSize ?? asset.file?.size ?? 0,
    type: asset.mimeType ?? asset.file?.type ?? 'image/jpeg',
    uri: asset.uri,
    file: asset.file,
    source: 'camera',
  });
}

/**
 * Memilih foto hasil lab / resep dari Galeri perangkat.
 */
export async function pickMedicalPhotoFromGallery(): Promise<SelectedMedicalAttachment | null> {
  if (Platform.OS !== 'web') {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      throw new Error(
        'Izin galeri ditolak. Aktifkan izin akses foto pada Pengaturan perangkat untuk memilih lampiran.'
      );
    }
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.85,
    allowsEditing: false,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const asset = result.assets[0];
  const fileName =
    asset.fileName?.trim() || `galeri_medis_${Date.now()}.jpg`;

  return validateAttachmentFile({
    name: fileName,
    size: asset.fileSize ?? asset.file?.size ?? 0,
    type: asset.mimeType ?? asset.file?.type ?? 'image/jpeg',
    uri: asset.uri,
    file: asset.file,
    source: 'gallery',
  });
}

/**
 * Memilih dokumen PDF atau gambar dari penyimpanan perangkat.
 */
export async function pickMedicalDocumentFile(): Promise<SelectedMedicalAttachment | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const asset = result.assets[0];
  return validateAttachmentFile({
    name: asset.name || `dokumen_medis_${Date.now()}.pdf`,
    size: asset.size ?? asset.file?.size ?? 0,
    type: asset.mimeType ?? asset.file?.type ?? 'application/pdf',
    uri: asset.uri,
    file: asset.file,
    source: 'document',
  });
}

/**
 * Mengunggah berkas rekam medis ke Supabase Storage PRIVATE bucket `medical-records`
 * menggunakan konvensi path `family/<family_member_id>/<filename>` yang dilindungi RLS.
 */
export async function uploadMedicalDocumentFile(
  fileObj: SelectedMedicalAttachment,
  familyMemberId: string
): Promise<{ storagePath: string; mimeType: string; sizeBytes: number }> {
  const validated = await validateAttachmentFile(fileObj);
  const ext = getFileExtension(validated.name, validated.type) || 'pdf';
  const baseName = validated.name
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40) || 'dokumen';
  const storagePath = `family/${familyMemberId}/${Date.now()}_${baseName}.${ext}`;

  let uploadBody: File | Blob | ArrayBuffer;

  if (validated.file) {
    uploadBody = validated.file;
  } else {
    const response = await fetch(validated.uri);
    if (!response.ok) {
      throw new Error('Gagal membaca berkas lokal dari perangkat sebelum unggah.');
    }
    uploadBody = await response.arrayBuffer();
  }

  const { error } = await supabase.storage
    .from(MEDICAL_BUCKET)
    .upload(storagePath, uploadBody, {
      contentType: validated.type,
      upsert: false,
    });

  if (error) {
    throw new Error(
      `Gagal mengunggah lampiran ke penyimpanan privat: ${error.message}`
    );
  }

  return {
    storagePath,
    mimeType: validated.type,
    sizeBytes: validated.size,
  };
}

function normalizeStoragePath(attachmentUrl: string): string {
  if (attachmentUrl.startsWith('medical-records/')) {
    return attachmentUrl.slice('medical-records/'.length);
  }
  return attachmentUrl;
}

export async function deleteMedicalAttachmentFile(
  attachmentUrl: string | null
): Promise<void> {
  if (!attachmentUrl) return;
  if (
    attachmentUrl.startsWith('http://') ||
    attachmentUrl.startsWith('https://')
  ) {
    return;
  }

  const storagePath = normalizeStoragePath(attachmentUrl);
  try {
    await supabase.storage.from(MEDICAL_BUCKET).remove([storagePath]);
  } catch {
    // Abaikan jika file lama tidak ada di bucket
  }
}

function isMissingColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('column') ||
    msg.includes('does not exist')
  );
}

/**
 * Membuat rekam medis baru milik anggota keluarga ke Supabase.
 */
export async function createMedicalRecord(
  params: CreateMedicalRecordParams
): Promise<AdminMedicalRecord> {
  let attachmentUrl: string | null = params.attachment_url || null;
  let attachmentMime: string | null = null;
  let attachmentSize: number | null = null;

  if (params.file) {
    const uploaded = await uploadMedicalDocumentFile(
      {
        name: params.file.name,
        size: params.file.size ?? 0,
        type: params.file.type ?? 'application/pdf',
        uri: params.file.uri ?? '',
        file: params.file.file,
        source: 'document',
      },
      params.family_member_id
    );
    attachmentUrl = uploaded.storagePath;
    attachmentMime = uploaded.mimeType;
    attachmentSize = uploaded.sizeBytes;
  }

  const formattedNotes = formatMedicalNotes({
    user_complaints: params.user_complaints,
    diagnosis_notes: params.diagnosis_notes,
    recommendations: params.recommendations,
  });

  const basePayload = {
    family_member_id: params.family_member_id,
    title: params.title.trim(),
    record_type: params.record_type,
    doctor_or_facility: params.doctor_or_facility?.trim() || null,
    record_date: params.record_date,
    diagnosis_notes: formattedNotes || null,
    attachment_url: attachmentUrl,
  };

  const extendedPayload = {
    ...basePayload,
    attachment_mime_type: attachmentMime,
    attachment_size_bytes: attachmentSize,
  };

  let data: Record<string, unknown> | null = null;
  const { data: extData, error: extError } = await supabase
    .from('medical_records')
    .insert(extendedPayload)
    .select('*')
    .single();

  if (extError) {
    if (isMissingColumnError(extError)) {
      const { data: fallbackData, error: baseError } = await supabase
        .from('medical_records')
        .insert(basePayload)
        .select('*')
        .single();
      if (baseError) {
        if (attachmentUrl) await deleteMedicalAttachmentFile(attachmentUrl);
        throw new Error(baseError.message || 'Gagal menyimpan rekam medis.');
      }
      data = fallbackData as Record<string, unknown>;
    } else {
      if (attachmentUrl) await deleteMedicalAttachmentFile(attachmentUrl);
      throw new Error(extError.message || 'Gagal menyimpan rekam medis.');
    }
  } else {
    data = extData as Record<string, unknown>;
  }

  const created: AdminMedicalRecord = {
    id: String(data.id),
    family_member_id: String(data.family_member_id),
    patient_name: 'Anggota Keluarga',
    relationship: 'Keluarga',
    title: String(data.title),
    record_type: data.record_type as RecordType,
    doctor_or_facility: (data.doctor_or_facility as string | null) ?? null,
    record_date: String(data.record_date),
    diagnosis_notes: (data.diagnosis_notes as string | null) ?? null,
    attachment_url: (data.attachment_url as string | null) ?? null,
    attachment_mime_type:
      (data.attachment_mime_type as string | null) ?? attachmentMime,
    attachment_size_bytes:
      (data.attachment_size_bytes as number | null) ?? attachmentSize,
    file_name: extractFileName((data.attachment_url as string | null) ?? null),
    created_at: String(data.created_at),
    updated_at: String(data.updated_at),
  };

  notifyMedicalRecordSubscribers();
  return created;
}

/**
 * Memperbarui rekam medis yang sudah ada (termasuk mengganti atau menghapus lampiran privat).
 */
export async function updateMedicalRecord(
  id: string,
  params: UpdateMedicalRecordParams
): Promise<AdminMedicalRecord> {
  const existing = await getMedicalRecordDetail(id);
  if (!existing) {
    throw new Error('Data rekam medis tidak ditemukan.');
  }

  let nextAttachmentUrl: string | null = existing.attachment_url;
  let nextMimeType: string | null = existing.attachment_mime_type ?? null;
  let nextSizeBytes: number | null = existing.attachment_size_bytes ?? null;
  let newlyUploadedPath: string | null = null;

  if (params.file) {
    const uploaded = await uploadMedicalDocumentFile(
      params.file,
      params.family_member_id
    );
    newlyUploadedPath = uploaded.storagePath;
    nextAttachmentUrl = uploaded.storagePath;
    nextMimeType = uploaded.mimeType;
    nextSizeBytes = uploaded.sizeBytes;
  } else if (params.removeExistingAttachment) {
    nextAttachmentUrl = null;
    nextMimeType = null;
    nextSizeBytes = null;
  }

  const formattedNotes = formatMedicalNotes({
    user_complaints: params.user_complaints,
    diagnosis_notes: params.diagnosis_notes,
    recommendations: params.recommendations,
  });

  const baseUpdate = {
    family_member_id: params.family_member_id,
    title: params.title.trim(),
    record_type: params.record_type,
    doctor_or_facility: params.doctor_or_facility?.trim() || null,
    record_date: params.record_date,
    diagnosis_notes: formattedNotes || null,
    attachment_url: nextAttachmentUrl,
    updated_at: new Date().toISOString(),
  };

  const extendedUpdate = {
    ...baseUpdate,
    attachment_mime_type: nextMimeType,
    attachment_size_bytes: nextSizeBytes,
  };

  let updatedRow: Record<string, unknown> | null = null;
  const { data: extData, error: extError } = await supabase
    .from('medical_records')
    .update(extendedUpdate)
    .eq('id', id)
    .select('*')
    .single();

  if (extError) {
    if (isMissingColumnError(extError)) {
      const { data: fallbackData, error: baseError } = await supabase
        .from('medical_records')
        .update(baseUpdate)
        .eq('id', id)
        .select('*')
        .single();
      if (baseError) {
        if (newlyUploadedPath) await deleteMedicalAttachmentFile(newlyUploadedPath);
        throw new Error(baseError.message || 'Gagal memperbarui rekam medis.');
      }
      updatedRow = fallbackData as Record<string, unknown>;
    } else {
      if (newlyUploadedPath) await deleteMedicalAttachmentFile(newlyUploadedPath);
      throw new Error(extError.message || 'Gagal memperbarui rekam medis.');
    }
  } else {
    updatedRow = extData as Record<string, unknown>;
  }

  // Hapus lampiran lama bila diganti atau dihapus oleh pengguna
  if (
    existing.attachment_url &&
    (newlyUploadedPath || params.removeExistingAttachment) &&
    existing.attachment_url !== nextAttachmentUrl
  ) {
    await deleteMedicalAttachmentFile(existing.attachment_url);
  }

  notifyMedicalRecordSubscribers();

  return {
    ...existing,
    family_member_id: String(updatedRow.family_member_id),
    title: String(updatedRow.title),
    record_type: updatedRow.record_type as RecordType,
    doctor_or_facility:
      (updatedRow.doctor_or_facility as string | null) ?? null,
    record_date: String(updatedRow.record_date),
    diagnosis_notes: (updatedRow.diagnosis_notes as string | null) ?? null,
    attachment_url: (updatedRow.attachment_url as string | null) ?? null,
    attachment_mime_type:
      (updatedRow.attachment_mime_type as string | null) ?? nextMimeType,
    attachment_size_bytes:
      (updatedRow.attachment_size_bytes as number | null) ?? nextSizeBytes,
    file_name: extractFileName(
      (updatedRow.attachment_url as string | null) ?? null
    ),
    updated_at: String(updatedRow.updated_at),
  };
}

/**
 * Menghapus rekam medis beserta lampiran privatnya dari Supabase.
 */
export async function deleteMedicalRecord(id: string): Promise<void> {
  const existing = await getMedicalRecordDetail(id);

  const { error } = await supabase.from('medical_records').delete().eq('id', id);
  if (error) {
    throw new Error(
      error.message ||
        'Gagal menghapus rekam medis. Hanya Kepala Keluarga yang berhak menghapus arsip.'
    );
  }

  if (existing?.attachment_url) {
    await deleteMedicalAttachmentFile(existing.attachment_url);
  }

  notifyMedicalRecordSubscribers();
}

/**
 * Mengambil rekam medis pengguna dari Supabase (diisolasi oleh RLS keluarga).
 */
export async function getUserMedicalRecords(
  familyMemberId?: string
): Promise<AdminMedicalRecord[]> {
  let query = supabase
    .from('medical_records')
    .select(
      `
      id,
      family_member_id,
      title,
      record_type,
      doctor_or_facility,
      record_date,
      diagnosis_notes,
      attachment_url,
      created_at,
      updated_at,
      family_members (
        id,
        name,
        relationship
      )
    `
    )
    .order('record_date', { ascending: false });

  if (familyMemberId && familyMemberId !== 'all') {
    query = query.eq('family_member_id', familyMemberId);
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(
      error.message || 'Gagal memuat daftar rekam medis dari database.'
    );
  }

  return (data ?? []).map((item: Record<string, unknown>) => {
    const fm = item.family_members as
      | { name?: string | null; relationship?: string | null }
      | null
      | undefined;
    const attUrl = (item.attachment_url as string | null) ?? null;

    return {
      id: String(item.id),
      family_member_id: String(item.family_member_id),
      patient_name: fm?.name || 'Anggota Keluarga',
      relationship: fm?.relationship || 'Keluarga',
      title: String(item.title),
      record_type: item.record_type as RecordType,
      doctor_or_facility: (item.doctor_or_facility as string | null) ?? null,
      record_date: String(item.record_date),
      diagnosis_notes: (item.diagnosis_notes as string | null) ?? null,
      attachment_url: attUrl,
      file_name: extractFileName(attUrl),
      created_at: String(item.created_at),
      updated_at: String(item.updated_at),
    };
  });
}

/**
 * Mengambil daftar rekam medis untuk Admin dari Supabase.
 */
export async function getAdminMedicalRecords(
  options: MedicalRecordQueryOptions = {}
): Promise<MedicalRecordQueryResult> {
  const {
    search = '',
    typeFilter = 'all',
    hasDiagnosisFilter = 'all',
    page = 1,
    pageSize = 10,
  } = options;

  try {
    let query = supabase
      .from('medical_records')
      .select(
        `
        id,
        family_member_id,
        title,
        record_type,
        doctor_or_facility,
        record_date,
        diagnosis_notes,
        attachment_url,
        created_at,
        updated_at,
        family_members (
          id,
          name,
          relationship,
          family_id,
          families (
            id,
            family_name,
            created_by,
            profiles:created_by (
              id,
              full_name,
              callsign
            )
          )
        )
      `,
        { count: 'exact' }
      );

    if (typeFilter && typeFilter !== 'all') {
      query = query.eq('record_type', typeFilter);
    }

    if (hasDiagnosisFilter === 'with_diagnosis') {
      query = query.not('diagnosis_notes', 'is', null);
    } else if (hasDiagnosisFilter === 'without_diagnosis') {
      query = query.is('diagnosis_notes', null);
    }

    query = query.order('record_date', { ascending: false });

    const { data, error } = await query;

    if (error) {
      return getFilteredLocalRecords(options);
    }

    if (!data || data.length === 0) {
      return {
        records: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
      };
    }

    let mappedRecords: AdminMedicalRecord[] = data.map(
      (item: Record<string, unknown>) => {
        const famMember = item.family_members as
          | {
              name?: string;
              relationship?: string;
              families?: {
                family_name?: string;
                profiles?: { full_name?: string; callsign?: string };
              };
            }
          | undefined;
        const family = famMember?.families;
        const ownerProfile = family?.profiles;
        const attUrl = (item.attachment_url as string | null) ?? null;

        return {
          id: String(item.id),
          family_member_id: String(item.family_member_id),
          patient_name: famMember?.name || 'Pasien CareFam',
          relationship: famMember?.relationship || 'Anggota',
          family_name: family?.family_name || 'Keluarga CareFam',
          account_owner:
            ownerProfile?.callsign || ownerProfile?.full_name || 'Pengguna',
          title: String(item.title),
          record_type: item.record_type as RecordType,
          doctor_or_facility:
            (item.doctor_or_facility as string | null) ?? null,
          record_date: String(item.record_date),
          diagnosis_notes: (item.diagnosis_notes as string | null) ?? null,
          attachment_url: attUrl,
          file_name: extractFileName(attUrl),
          created_at: String(item.created_at),
          updated_at: String(item.updated_at),
        };
      }
    );

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      mappedRecords = mappedRecords.filter(
        (rec) =>
          rec.title.toLowerCase().includes(q) ||
          rec.patient_name.toLowerCase().includes(q) ||
          Boolean(
            rec.doctor_or_facility &&
              rec.doctor_or_facility.toLowerCase().includes(q)
          ) ||
          Boolean(
            rec.diagnosis_notes &&
              rec.diagnosis_notes.toLowerCase().includes(q)
          ) ||
          Boolean(
            rec.family_name && rec.family_name.toLowerCase().includes(q)
          )
      );
    }

    const totalCount = mappedRecords.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const startIndex = (page - 1) * pageSize;
    const paginatedRecords = mappedRecords.slice(
      startIndex,
      startIndex + pageSize
    );

    return {
      records: paginatedRecords,
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  } catch {
    return getFilteredLocalRecords(options);
  }
}

function getFilteredLocalRecords(
  options: MedicalRecordQueryOptions
): MedicalRecordQueryResult {
  const {
    search = '',
    typeFilter = 'all',
    hasDiagnosisFilter = 'all',
    page = 1,
    pageSize = 10,
  } = options;

  let filtered = [...localRecordsStore];

  if (typeFilter && typeFilter !== 'all') {
    filtered = filtered.filter((r) => r.record_type === typeFilter);
  }

  if (hasDiagnosisFilter === 'with_diagnosis') {
    filtered = filtered.filter(
      (r) => r.diagnosis_notes && r.diagnosis_notes.trim().length > 0
    );
  } else if (hasDiagnosisFilter === 'without_diagnosis') {
    filtered = filtered.filter(
      (r) => !r.diagnosis_notes || r.diagnosis_notes.trim().length === 0
    );
  }

  if (search.trim()) {
    const q = search.trim().toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.patient_name.toLowerCase().includes(q) ||
        Boolean(
          r.doctor_or_facility &&
            r.doctor_or_facility.toLowerCase().includes(q)
        )
    );
  }

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startIndex = (page - 1) * pageSize;

  return {
    records: filtered.slice(startIndex, startIndex + pageSize),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

/**
 * Mengambil detail 1 berkas rekam medis berdasarkan ID.
 */
export async function getMedicalRecordDetail(
  id: string
): Promise<AdminMedicalRecord | null> {
  const { data, error } = await supabase
    .from('medical_records')
    .select(
      `
      id,
      family_member_id,
      title,
      record_type,
      doctor_or_facility,
      record_date,
      diagnosis_notes,
      attachment_url,
      created_at,
      updated_at,
      family_members (
        id,
        name,
        relationship,
        family_id,
        families (
          id,
          family_name,
          created_by,
          profiles:created_by (
            id,
            full_name,
            callsign
          )
        )
      )
    `
    )
    .eq('id', id)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  const row = data as Record<string, unknown>;
  const famMember = row.family_members as
    | {
        name?: string;
        relationship?: string;
        families?: {
          family_name?: string;
          profiles?: { full_name?: string; callsign?: string };
        };
      }
    | undefined;
  const family = famMember?.families;
  const ownerProfile = family?.profiles;
  const attUrl = (row.attachment_url as string | null) ?? null;

  return {
    id: String(row.id),
    family_member_id: String(row.family_member_id),
    patient_name: famMember?.name || 'Pasien CareFam',
    relationship: famMember?.relationship || 'Anggota',
    family_name: family?.family_name || 'Keluarga CareFam',
    account_owner:
      ownerProfile?.callsign || ownerProfile?.full_name || 'Pengguna',
    title: String(row.title),
    record_type: row.record_type as RecordType,
    doctor_or_facility: (row.doctor_or_facility as string | null) ?? null,
    record_date: String(row.record_date),
    diagnosis_notes: (row.diagnosis_notes as string | null) ?? null,
    attachment_url: attUrl,
    file_name: extractFileName(attUrl),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

/**
 * Menghasilkan Signed URL privat berbatas waktu (5 menit) untuk mengakses lampiran.
 * TIDAK PERNAH memanggil getPublicUrl() karena bucket rekam medis bersifat privat.
 */
export async function getMedicalRecordFileUrl(
  attachmentUrl: string | null
): Promise<string | null> {
  if (!attachmentUrl) return null;

  if (
    attachmentUrl.startsWith('http://') ||
    attachmentUrl.startsWith('https://')
  ) {
    return attachmentUrl;
  }

  const storagePath = normalizeStoragePath(attachmentUrl);
  const { data, error } = await supabase.storage
    .from(MEDICAL_BUCKET)
    .createSignedUrl(storagePath, 300);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}
