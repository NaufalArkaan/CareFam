import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  createUserReport,
  getMyReports,
} from '../services/reportService';
import { styles, userReportColors } from '../styles/userReports.styles';
import type { ReportStatus, ReportType, UserReport } from '../types/admin';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
  triggerWarningHaptic,
} from '../utils/haptics';

type ReportTab = 'create' | 'history';

interface ReportCategoryOption {
  key: ReportType;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}

const REPORT_CATEGORIES: readonly ReportCategoryOption[] = [
  { key: 'complaint', label: 'Keluhan Layanan', icon: 'chatbox-ellipses-outline' },
  { key: 'data_issue', label: 'Kesalahan Data', icon: 'document-text-outline' },
  { key: 'abuse', label: 'Penyalahgunaan', icon: 'shield-outline' },
  { key: 'other', label: 'Lainnya', icon: 'ellipsis-horizontal-circle-outline' },
];

function getTypeBadge(type: ReportType): {
  label: string;
  bg: string;
  border: string;
  text: string;
} {
  switch (type) {
    case 'data_issue':
      return {
        label: 'Kesalahan Data',
        bg: '#FEF3C7',
        border: '#FDE68A',
        text: '#B45309',
      };
    case 'abuse':
      return {
        label: 'Penyalahgunaan',
        bg: '#FEE2E2',
        border: '#FECACA',
        text: '#DC2626',
      };
    case 'complaint':
      return {
        label: 'Keluhan Layanan',
        bg: '#EFF6FF',
        border: '#BFDBFE',
        text: '#1D4ED8',
      };
    case 'other':
      return {
        label: 'Lainnya',
        bg: '#F1F5F9',
        border: '#CBD5E1',
        text: '#475569',
      };
  }
}

function getStatusBadge(status: ReportStatus): {
  label: string;
  bg: string;
  border: string;
  text: string;
  icon: keyof typeof Ionicons.glyphMap;
} {
  switch (status) {
    case 'pending':
      return {
        label: 'Menunggu',
        bg: '#FFFBEB',
        border: '#FDE68A',
        text: '#D97706',
        icon: 'time-outline',
      };
    case 'in_progress':
      return {
        label: 'Diproses',
        bg: '#EFF6FF',
        border: '#BFDBFE',
        text: '#2563EB',
        icon: 'sync-outline',
      };
    case 'resolved':
      return {
        label: 'Selesai',
        bg: '#ECFDF5',
        border: '#A7F3D0',
        text: '#059669',
        icon: 'checkmark-circle-outline',
      };
    case 'rejected':
      return {
        label: 'Ditolak',
        bg: '#F3F4F6',
        border: '#E5E7EB',
        text: '#6B7280',
        icon: 'close-circle-outline',
      };
  }
}

function formatDateTime(isoString: string): string {
  try {
    return new Date(isoString).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

export default function UserReportsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [activeTab, setActiveTab] = useState<ReportTab>('create');

  // Form state
  const [reportType, setReportType] = useState<ReportType>('complaint');
  const [title, setTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // History state
  const [myReports, setMyReports] = useState<UserReport[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadMyReports = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshing(true);
    else setIsLoadingHistory(true);
    setHistoryError(null);

    try {
      const list = await getMyReports();
      setMyReports(list);
    } catch (err: unknown) {
      setHistoryError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat riwayat laporan Anda.'
      );
    } finally {
      setIsLoadingHistory(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadMyReports();
  }, [loadMyReports]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/profile');
    }
  };

  const handleSwitchTab = (tab: ReportTab) => {
    if (tab === activeTab) return;
    void triggerSelectionHaptic();
    setActiveTab(tab);
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;

    setFormError(null);

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();

    if (trimmedTitle.length < 3) {
      void triggerWarningHaptic();
      setFormError('Judul laporan wajib diisi (minimal 3 karakter).');
      return;
    }

    if (trimmedDesc.length < 10) {
      void triggerWarningHaptic();
      setFormError(
        'Jelaskan detail laporan minimal 10 karakter agar admin dapat menindaklanjuti.'
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const created = await createUserReport({
        reportType,
        title: trimmedTitle,
        description: trimmedDesc,
      });

      void triggerSuccessHaptic();
      setMyReports((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);
      setTitle('');
      setDescription('');
      setReportType('complaint');
      setActiveTab('history');

      const successText =
        'Laporan Anda berhasil dikirim dan masuk ke Manajemen Laporan Admin CareFam.';
      if (Platform.OS === 'web') {
        window.alert(successText);
      } else {
        Alert.alert('Laporan Terkirim', successText);
      }
    } catch (err: unknown) {
      void triggerErrorHaptic();
      setFormError(
        err instanceof Error
          ? err.message
          : 'Gagal mengirim laporan. Silakan coba lagi.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Header Soft Gradient */}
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
          <View style={styles.headerTopRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              style={styles.backIconBtn}
              onPress={handleBack}
            >
              <Ionicons
                name="chevron-back"
                size={20}
                color={userReportColors.primary}
              />
            </Pressable>

            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle}>Laporan & Bantuan</Text>
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                Laporkan kendala atau masukan ke Admin CareFam
              </Text>
            </View>
          </View>
        </LinearGradient>
      </View>

      {/* Tab Switcher: Buat Laporan vs Riwayat Saya */}
      <View style={styles.tabBarContainer}>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'create' }}
          style={[
            styles.tabButton,
            activeTab === 'create' && styles.tabButtonActive,
          ]}
          onPress={() => handleSwitchTab('create')}
        >
          <Ionicons
            name="create-outline"
            size={16}
            color={
              activeTab === 'create'
                ? userReportColors.accent
                : userReportColors.muted
            }
          />
          <Text
            style={[
              styles.tabButtonText,
              activeTab === 'create' && styles.tabButtonTextActive,
            ]}
          >
            Buat Laporan
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'history' }}
          style={[
            styles.tabButton,
            activeTab === 'history' && styles.tabButtonActive,
          ]}
          onPress={() => handleSwitchTab('history')}
        >
          <Ionicons
            name="list-outline"
            size={16}
            color={
              activeTab === 'history'
                ? userReportColors.accent
                : userReportColors.muted
            }
          />
          <Text
            style={[
              styles.tabButtonText,
              activeTab === 'history' && styles.tabButtonTextActive,
            ]}
          >
            Riwayat Saya
          </Text>
          {myReports.length > 0 ? (
            <View style={styles.tabCountBadge}>
              <Text style={styles.tabCountBadgeText}>{myReports.length}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            activeTab === 'history' ? (
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={() => {
                  void loadMyReports(true);
                }}
                colors={[userReportColors.accent]}
              />
            ) : undefined
          }
        >
          {activeTab === 'create' ? (
            <>
              {/* Info Banner */}
              <View style={styles.infoBanner}>
                <Ionicons
                  name="information-circle"
                  size={20}
                  color={userReportColors.accent}
                />
                <Text style={styles.infoBannerText}>
                  Laporan yang Anda kirim akan langsung diteruskan ke panel
                  Report Management Admin. Anda dapat memantau status dan
                  tanggapan Admin pada tab Riwayat Saya.
                </Text>
              </View>

              {/* Form Card */}
              <View style={styles.formCard}>
                {formError ? (
                  <View style={styles.errorBanner}>
                    <Ionicons
                      name="alert-circle"
                      size={18}
                      color={userReportColors.danger}
                    />
                    <Text style={styles.errorBannerText}>{formError}</Text>
                  </View>
                ) : null}

                {/* Kategori Laporan */}
                <Text style={styles.fieldLabel}>
                  Kategori Laporan <Text style={styles.requiredStar}>*</Text>
                </Text>
                <View style={styles.categoryGrid}>
                  {REPORT_CATEGORIES.map((cat) => {
                    const selected = cat.key === reportType;
                    return (
                      <Pressable
                        key={cat.key}
                        accessibilityRole="button"
                        disabled={isSubmitting}
                        style={[
                          styles.categoryChip,
                          selected && styles.categoryChipSelected,
                        ]}
                        onPress={() => {
                          if (!selected) {
                            void triggerSelectionHaptic();
                            setReportType(cat.key);
                          }
                        }}
                      >
                        <Ionicons
                          name={cat.icon}
                          size={15}
                          color={
                            selected
                              ? userReportColors.accent
                              : userReportColors.muted
                          }
                        />
                        <Text
                          style={[
                            styles.categoryChipText,
                            selected && styles.categoryChipTextSelected,
                          ]}
                        >
                          {cat.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Judul Laporan */}
                <View style={styles.inputGroup}>
                  <Text style={styles.fieldLabel}>
                    Judul Laporan <Text style={styles.requiredStar}>*</Text>
                  </Text>
                  <TextInput
                    style={styles.textInput}
                    placeholder="Contoh: Nomor telepon klinik tidak aktif"
                    placeholderTextColor="#94A3B8"
                    value={title}
                    onChangeText={(val) => {
                      setTitle(val);
                      if (formError) setFormError(null);
                    }}
                    maxLength={200}
                    editable={!isSubmitting}
                    accessibilityLabel="Judul Laporan"
                  />
                  <View style={styles.inputMetaRow}>
                    <Text style={styles.inputHint}>Ringkas dan jelas</Text>
                    <Text style={styles.inputHint}>{title.length}/200</Text>
                  </View>
                </View>

                {/* Deskripsi Detail */}
                <View style={styles.inputGroup}>
                  <Text style={styles.fieldLabel}>
                    Detail Kendala / Masukan{' '}
                    <Text style={styles.requiredStar}>*</Text>
                  </Text>
                  <TextInput
                    style={styles.textArea}
                    placeholder="Jelaskan kronologi, halaman terkait, atau data yang perlu diperbaiki..."
                    placeholderTextColor="#94A3B8"
                    value={description}
                    onChangeText={(val) => {
                      setDescription(val);
                      if (formError) setFormError(null);
                    }}
                    multiline
                    numberOfLines={5}
                    editable={!isSubmitting}
                    accessibilityLabel="Detail Laporan"
                  />
                  <View style={styles.inputMetaRow}>
                    <Text style={styles.inputHint}>Minimal 10 karakter</Text>
                    <Text style={styles.inputHint}>
                      {description.trim().length} karakter
                    </Text>
                  </View>
                </View>

                {/* Tombol Kirim */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kirim Laporan ke Admin"
                  disabled={isSubmitting}
                  style={({ pressed }) => [
                    styles.submitButton,
                    isSubmitting && styles.submitButtonDisabled,
                    pressed && !isSubmitting && { opacity: 0.88 },
                  ]}
                  onPress={() => {
                    void handleSubmit();
                  }}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="send" size={16} color="#FFFFFF" />
                  )}
                  <Text style={styles.submitButtonText}>
                    {isSubmitting ? 'Mengirim Laporan...' : 'Kirim Laporan'}
                  </Text>
                </Pressable>
              </View>
            </>
          ) : isLoadingHistory && !isRefreshing ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator
                size="large"
                color={userReportColors.accent}
              />
              <Text style={styles.loadingText}>
                Memuat riwayat laporan Anda...
              </Text>
            </View>
          ) : historyError ? (
            <View style={styles.errorBanner}>
              <Ionicons
                name="alert-circle"
                size={18}
                color={userReportColors.danger}
              />
              <Text style={styles.errorBannerText}>{historyError}</Text>
            </View>
          ) : myReports.length === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconCircle}>
                <Ionicons
                  name="document-text-outline"
                  size={28}
                  color={userReportColors.accent}
                />
              </View>
              <Text style={styles.emptyTitle}>Belum Ada Laporan</Text>
              <Text style={styles.emptySubtitle}>
                Anda belum pernah mengirimkan laporan. Jika menemukan kesalahan
                data atau kendala layanan, kirimkan laporan agar Admin dapat
                membantu.
              </Text>
              <Pressable
                accessibilityRole="button"
                style={styles.emptyActionButton}
                onPress={() => handleSwitchTab('create')}
              >
                <Text style={styles.emptyActionButtonText}>
                  Buat Laporan Pertama
                </Text>
              </Pressable>
            </View>
          ) : (
            myReports.map((item) => {
              const typeBadge = getTypeBadge(item.report_type);
              const statusBadge = getStatusBadge(item.status);
              return (
                <View key={item.id} style={styles.reportCard}>
                  <View style={styles.reportCardTopRow}>
                    <View
                      style={[
                        styles.typePill,
                        {
                          backgroundColor: typeBadge.bg,
                          borderColor: typeBadge.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.typePillText,
                          { color: typeBadge.text },
                        ]}
                      >
                        {typeBadge.label}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.statusPill,
                        {
                          backgroundColor: statusBadge.bg,
                          borderColor: statusBadge.border,
                        },
                      ]}
                    >
                      <Ionicons
                        name={statusBadge.icon}
                        size={12}
                        color={statusBadge.text}
                      />
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: statusBadge.text },
                        ]}
                      >
                        {statusBadge.label}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.reportTitle}>{item.title}</Text>
                  <Text style={styles.reportDescription}>
                    {item.description}
                  </Text>

                  {item.admin_notes ? (
                    <View style={styles.adminResponseBox}>
                      <Text style={styles.adminResponseLabel}>
                        Tanggapan Admin CareFam:
                      </Text>
                      <Text style={styles.adminResponseText}>
                        {item.admin_notes}
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.reportFooterRow}>
                    <Text style={styles.reportDateText}>
                      Dikirim {formatDateTime(item.created_at)}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
