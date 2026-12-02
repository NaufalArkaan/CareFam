import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getAdminSOSRequests,
  getSOSSimulationStatusLabel,
  parseSOSSimulationMeta,
  updateSOSStatus,
} from '../../services/sosService';
import {
  SOSChannel,
  SOSEmergencyType,
  SOSRequest,
  SOSStatus,
  SOSStatusSummary,
} from '../../types/admin';
import { sosColors, styles } from '../../styles/adminSOS.styles';
import { adminColors } from '../../styles/adminDashboard.styles';
import {
  triggerErrorHaptic,
  triggerLightImpact,
  triggerMediumImpact,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from '../../utils/haptics';

interface TypeFilterItem {
  key: string;
  label: string;
  type?: SOSEmergencyType;
}

const TYPE_FILTERS: readonly TypeFilterItem[] = [
  { key: 'all', label: 'Semua Kategori' },
  { key: 'medis', label: 'Kondisi Medis', type: 'medis' },
  { key: 'lansia', label: 'Darurat Lansia', type: 'lansia' },
  { key: 'kecelakaan', label: 'Kecelakaan', type: 'kecelakaan' },
  { key: 'anak', label: 'Darurat Anak', type: 'anak' },
  { key: 'lainnya', label: 'Lainnya', type: 'lainnya' },
];

interface ChannelFilterItem {
  key: 'all' | SOSChannel;
  label: string;
}

const CHANNEL_FILTERS: readonly ChannelFilterItem[] = [
  { key: 'all', label: 'Semua Jalur' },
  { key: 'family_contact', label: 'Kontak Keluarga' },
  { key: 'ambulance_demo', label: 'Cari Ambulans' },
];

function getTypeBadge(type: SOSEmergencyType) {
  switch (type) {
    case 'medis':
      return {
        label: 'Kondisi Medis',
        bg: '#FEE2E2',
        border: '#FECACA',
        text: '#DC2626',
      };
    case 'lansia':
      return {
        label: 'Lansia',
        bg: '#FAF5FF',
        border: '#E9D5FF',
        text: '#9333EA',
      };
    case 'kecelakaan':
      return {
        label: 'Kecelakaan',
        bg: '#FFF7ED',
        border: '#FED7AA',
        text: '#EA580C',
      };
    case 'anak':
      return {
        label: 'Anak',
        bg: '#EFF6FF',
        border: '#BFDBFE',
        text: '#2563EB',
      };
    case 'lainnya':
      return {
        label: 'Lainnya',
        bg: '#F1F5F9',
        border: '#CBD5E1',
        text: '#475569',
      };
  }
}

function getStatusBadge(status: SOSStatus) {
  switch (status) {
    case 'active':
      return {
        label: getSOSSimulationStatusLabel('active'),
        bg: '#FEE2E2',
        border: '#FCA5A5',
        text: '#DC2626',
        icon: 'alert-circle' as const,
      };
    case 'responding':
      return {
        label: getSOSSimulationStatusLabel('responding'),
        bg: '#FEF3C7',
        border: '#FDE68A',
        text: '#D97706',
        icon: 'eye' as const,
      };
    case 'resolved':
      return {
        label: getSOSSimulationStatusLabel('resolved'),
        bg: '#ECFDF5',
        border: '#A7F3D0',
        text: '#059669',
        icon: 'checkmark-circle' as const,
      };
    case 'cancelled':
      return {
        label: getSOSSimulationStatusLabel('cancelled'),
        bg: '#F3F4F6',
        border: '#E5E7EB',
        text: '#6B7280',
        icon: 'close-circle' as const,
      };
  }
}

export default function AdminSOSScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // State pencarian, filter, dan pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedChannel, setSelectedChannel] = useState<'all' | SOSChannel>(
    'all'
  );
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // State data SOS dari Supabase
  const [requests, setRequests] = useState<SOSRequest[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [isTableMissing, setIsTableMissing] = useState(false);
  const [summary, setSummary] = useState<SOSStatusSummary>({
    total: 0,
    active: 0,
    responding: 0,
    resolved: 0,
    cancelled: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // State Modal Detail & Pembaruan Status Simulasi
  const [selectedSOS, setSelectedSOS] = useState<SOSRequest | null>(null);
  const [isDetailModalVisible, setIsDetailModalVisible] = useState(false);
  const [editStatus, setEditStatus] = useState<SOSStatus>('active');
  const [editFacility, setEditFacility] = useState('');
  const [editResponderNotes, setEditResponderNotes] = useState('');
  const [isSavingStatus, setIsSavingStatus] = useState(false);

  const loadRequests = useCallback(
    async (targetPage: number = 1, isRefresh: boolean = false) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setErrorMessage(null);

      try {
        const result = await getAdminSOSRequests({
          search: searchQuery,
          typeFilter: selectedType,
          statusFilter: selectedStatus,
          channelFilter: selectedChannel,
          page: targetPage,
          pageSize,
        });

        setRequests(result.requests);
        setTotalPages(result.totalPages);
        setPage(result.page);
        setSummary(result.summary);
        setIsTableMissing(Boolean(result.isSupabaseTableMissing));
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memuat data pemantauan simulasi SOS dari Supabase.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [searchQuery, selectedType, selectedStatus, selectedChannel]
  );

  useEffect(() => {
    void loadRequests(1);
  }, [selectedType, selectedStatus, selectedChannel, loadRequests]);

  const handleSearchSubmit = () => {
    void loadRequests(1);
  };

  const handleRefresh = () => {
    void loadRequests(1, true);
  };

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/admin/dashboard');
    }
  };

  const handleOpenDetail = (item: SOSRequest) => {
    void triggerLightImpact();
    setSelectedSOS(item);
    setEditStatus(item.status);
    setEditFacility(item.dispatched_facility || '');
    setEditResponderNotes(item.responder_notes || '');
    setIsDetailModalVisible(true);
  };

  const handleSaveStatus = async () => {
    if (!selectedSOS) return;

    void triggerMediumImpact();
    setIsSavingStatus(true);
    try {
      const updated = await updateSOSStatus(selectedSOS.id, {
        status: editStatus,
        dispatched_facility: editFacility.trim() || null,
        responder_notes: editResponderNotes.trim() || null,
      });

      setSelectedSOS(updated);
      setRequests((prev) =>
        prev.map((r) => (r.id === updated.id ? updated : r))
      );

      void triggerSuccessHaptic();
      const successMsg =
        'Status simulasi SOS berhasil diperbarui. Perubahan ini hanya berlaku untuk data simulasi di aplikasi.';
      if (Platform.OS === 'web') {
        window.alert(successMsg);
      } else {
        Alert.alert('Status Simulasi Diperbarui', successMsg);
      }

      void loadRequests(page, true);
    } catch (err: unknown) {
      void triggerErrorHaptic();
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan pembaruan status simulasi.';
      if (Platform.OS === 'web') {
        window.alert(`Gagal: ${msg}`);
      } else {
        Alert.alert('Gagal Memperbarui', msg);
      }
    } finally {
      setIsSavingStatus(false);
    }
  };

  const formatDateTime = (dateStr?: string | null) => {
    if (!dateStr) return '-';
    try {
      return new Date(dateStr).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <View style={styles.container}>
      {/* Header Gradien Admin SOS */}
      <LinearGradient
        colors={[adminColors.pastelBlue, '#FFE4E6', adminColors.background]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={[
          styles.headerGradient,
          { paddingTop: Math.max(insets.top + 8, 44) },
        ]}
      >
        <View style={styles.headerTopNav}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali ke Dashboard Admin"
            style={styles.backButton}
            onPress={handleBack}
          >
            <Ionicons
              name="arrow-back"
              size={17}
              color={adminColors.textPrimary}
            />
            <Text style={styles.backButtonText}>Dashboard</Text>
          </Pressable>

          <View style={styles.headerBadge}>
            <View style={styles.headerBadgeDot} />
            <Text style={styles.headerBadgeText}>SIMULASI • SOS</Text>
          </View>
        </View>

        <Text style={styles.headerTitle}>Admin SOS Monitoring (Simulasi)</Text>
        <Text style={styles.headerSubtitle}>
          Memantau permintaan simulasi Emergency SOS dari User. Tidak melakukan
          panggilan, SMS, atau pengiriman bantuan darurat nyata.
        </Text>
      </LinearGradient>

      {/* Banner Peringatan Mode Simulasi */}
      <View
        style={{
          marginHorizontal: 16,
          marginTop: 12,
          padding: 12,
          borderRadius: 12,
          backgroundColor: '#FFFBEB',
          borderWidth: 1,
          borderColor: '#FDE68A',
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: 8,
        }}
      >
        <Ionicons name="information-circle" size={18} color="#B45309" />
        <Text
          style={{
            flex: 1,
            fontSize: 12,
            color: '#92400E',
            lineHeight: 17,
          }}
        >
          Seluruh data di halaman ini berstatus{' '}
          <Text style={{ fontWeight: '800' }}>SIMULASI PEMBELAJARAN</Text>.
          Admin hanya memantau catatan simulasi User tanpa menghubungi pihak
          eksternal.
          {isTableMissing
            ? ' (Catatan: Tabel public.sos_requests belum dibuat di Supabase; menampilkan catatan sesi lokal.)'
            : ''}
        </Text>
      </View>

      {/* Bar Metrik Rekap Status Simulasi */}
      <View style={styles.summaryRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tampilkan semua status simulasi"
          style={[
            styles.summaryPill,
            selectedStatus === 'all' && styles.summaryPillActive,
          ]}
          onPress={() => {
            if (selectedStatus !== 'all') void triggerSelectionHaptic();
            setSelectedStatus('all');
          }}
        >
          <Text style={styles.summaryNumber}>{summary.total}</Text>
          <Text style={styles.summaryLabel}>Total</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filter simulasi aktif"
          style={[
            styles.summaryPill,
            selectedStatus === 'active' && styles.summaryPillActive,
          ]}
          onPress={() => {
            if (selectedStatus !== 'active') void triggerSelectionHaptic();
            setSelectedStatus('active');
          }}
        >
          <Text
            style={[
              styles.summaryNumber,
              { color: sosColors.activeEmergency },
            ]}
          >
            {summary.active}
          </Text>
          <Text style={styles.summaryLabel}>Simulasi Aktif</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filter ditinjau admin"
          style={[
            styles.summaryPill,
            selectedStatus === 'responding' && styles.summaryPillActive,
          ]}
          onPress={() => {
            if (selectedStatus !== 'responding') void triggerSelectionHaptic();
            setSelectedStatus('responding');
          }}
        >
          <Text
            style={[
              styles.summaryNumber,
              { color: sosColors.respondingAmber },
            ]}
          >
            {summary.responding}
          </Text>
          <Text style={styles.summaryLabel}>Ditinjau</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filter simulasi selesai"
          style={[
            styles.summaryPill,
            selectedStatus === 'resolved' && styles.summaryPillActive,
          ]}
          onPress={() => {
            if (selectedStatus !== 'resolved') void triggerSelectionHaptic();
            setSelectedStatus('resolved');
          }}
        >
          <Text
            style={[styles.summaryNumber, { color: sosColors.resolvedGreen }]}
          >
            {summary.resolved}
          </Text>
          <Text style={styles.summaryLabel}>Selesai</Text>
        </Pressable>
      </View>

      {/* Kotak Pencarian & Filter Jalur + Kategori */}
      <View style={styles.filterSection}>
        <View style={styles.searchBox}>
          <Ionicons
            name="search-outline"
            size={18}
            color={adminColors.textMuted}
            style={styles.searchIcon}
          />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari identitas user, jalur, target, atau catatan simulasi..."
            placeholderTextColor={adminColors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="search"
          />
          {searchQuery.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hapus pencarian"
              style={styles.clearButton}
              onPress={() => {
                setSearchQuery('');
                void loadRequests(1);
              }}
            >
              <Ionicons
                name="close-circle"
                size={18}
                color={adminColors.textMuted}
              />
            </Pressable>
          ) : null}
        </View>

        {/* Filter Jalur Bantuan (Kontak Keluarga / Cari Ambulans) */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.chipsScroll, { marginBottom: 6 }]}
        >
          {CHANNEL_FILTERS.map((item) => {
            const isSelected = selectedChannel === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={`Filter jalur ${item.label}`}
                style={[
                  styles.filterChip,
                  isSelected && {
                    backgroundColor: adminColors.royalBlue,
                    borderColor: adminColors.royalBlue,
                  },
                ]}
                onPress={() => {
                  if (selectedChannel !== item.key) {
                    void triggerSelectionHaptic();
                  }
                  setSelectedChannel(item.key);
                }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    isSelected && styles.filterChipTextActive,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Filter Kategori Skenario */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {TYPE_FILTERS.map((item) => {
            const isSelected = selectedType === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={`Filter ${item.label}`}
                style={[
                  styles.filterChip,
                  isSelected && styles.filterChipActive,
                ]}
                onPress={() => {
                  if (selectedType !== item.key) {
                    void triggerSelectionHaptic();
                  }
                  setSelectedType(item.key);
                }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    isSelected && styles.filterChipTextActive,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Daftar Permintaan Simulasi SOS */}
      {isLoading && !isRefreshing ? (
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            paddingVertical: 48,
          }}
        >
          <ActivityIndicator size="large" color={sosColors.primary} />
          <Text
            style={{
              marginTop: 12,
              color: adminColors.textMuted,
              fontSize: 13,
            }}
          >
            Memuat data simulasi SOS dari Supabase...
          </Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.stateContainer}>
          <Ionicons
            name="alert-circle-outline"
            size={40}
            color={sosColors.primary}
          />
          <Text style={styles.stateTitle}>Gagal Mengambil Data Simulasi</Text>
          <Text style={styles.stateSubtitle}>{errorMessage}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Muat ulang data simulasi SOS"
            style={styles.retryButton}
            onPress={() => {
              void loadRequests(1);
            }}
          >
            <Text style={styles.retryButtonText}>Coba Lagi</Text>
          </Pressable>
        </View>
      ) : requests.length === 0 ? (
        <View style={styles.stateContainer}>
          <Ionicons
            name="radio-outline"
            size={40}
            color={adminColors.textMuted}
          />
          <Text style={styles.stateTitle}>
            Belum Ada Permintaan Simulasi SOS
          </Text>
          <Text style={styles.stateSubtitle}>
            {searchQuery ||
            selectedType !== 'all' ||
            selectedStatus !== 'all' ||
            selectedChannel !== 'all'
              ? 'Tidak ditemukan catatan simulasi yang sesuai dengan pencarian atau filter aktif.'
              : 'Belum ada permintaan simulasi SOS yang dikirim oleh User. Jalankan simulasi melalui menu Emergency SOS pada akun User untuk melihat data masuk di sini.'}
          </Text>
          {searchQuery ||
          selectedType !== 'all' ||
          selectedStatus !== 'all' ||
          selectedChannel !== 'all' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reset seluruh filter SOS"
              style={styles.retryButton}
              onPress={() => {
                setSearchQuery('');
                setSelectedType('all');
                setSelectedStatus('all');
                setSelectedChannel('all');
              }}
            >
              <Text style={styles.retryButtonText}>Reset Semua Filter</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <FlatList
          data={requests}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              colors={[sosColors.primary]}
              tintColor={sosColors.primary}
            />
          }
          renderItem={({ item }) => {
            const typeBadge = getTypeBadge(item.emergency_type);
            const statusBadge = getStatusBadge(item.status);
            const meta = parseSOSSimulationMeta(item);
            const isActive = item.status === 'active';

            return (
              <View style={[styles.card, isActive && styles.cardActiveUrgent]}>
                {/* Header Kartu: SIMULASI + Jalur + Status */}
                <View
                  style={[
                    styles.cardHeader,
                    { flexWrap: 'wrap', gap: 6 },
                  ]}
                >
                  <View style={styles.badgeRow}>
                    <View
                      style={{
                        backgroundColor: '#FEF3C7',
                        borderWidth: 1,
                        borderColor: '#FDE68A',
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 8,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '800',
                          color: '#B45309',
                        }}
                      >
                        SIMULASI
                      </Text>
                    </View>

                    <View
                      style={{
                        backgroundColor: '#EFF6FF',
                        borderWidth: 1,
                        borderColor: '#BFDBFE',
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 8,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '700',
                          color: '#1D4ED8',
                        }}
                      >
                        {meta.channelLabel}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.typeBadge,
                        {
                          backgroundColor: typeBadge.bg,
                          borderColor: typeBadge.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.typeBadgeText,
                          { color: typeBadge.text },
                        ]}
                      >
                        {typeBadge.label}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.statusBadge,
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
                          styles.statusBadgeText,
                          { color: statusBadge.text },
                        ]}
                      >
                        {statusBadge.label}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.dateText}>
                    {formatDateTime(item.created_at)}
                  </Text>
                </View>

                {/* Identitas User (tanpa tombol dialer / panggilan nyata) */}
                <View
                  style={[
                    styles.callerRow,
                    { flexWrap: 'wrap', gap: 6 },
                  ]}
                >
                  <Text style={[styles.callerNameText, { flexShrink: 1 }]}>
                    {item.caller_name}
                  </Text>
                </View>

                {/* Target Jalur Simulasi */}
                {item.family_member_name ? (
                  <View
                    style={[
                      styles.patientInfoRow,
                      { flexWrap: 'wrap' },
                    ]}
                  >
                    <Text style={styles.patientLabel}>Target Simulasi:</Text>
                    <Text style={[styles.patientValue, { flexShrink: 1 }]}>
                      {item.family_member_name}
                    </Text>
                  </View>
                ) : null}

                {/* Lokasi Demo (Jika Diizinkan & Tersedia) */}
                <View style={styles.locationBox}>
                  <Ionicons
                    name="location-outline"
                    size={15}
                    color={sosColors.primary}
                  />
                  <Text style={styles.locationText}>
                    {item.latitude !== null && item.longitude !== null
                      ? `${item.location_address || 'Koordinat Demo'}: ${Number(item.latitude).toFixed(5)}, ${Number(item.longitude).toFixed(5)}`
                      : item.location_address ||
                        'Lokasi perangkat tidak disertakan pada simulasi ini'}
                  </Text>
                </View>

                {/* Catatan Simulasi */}
                <Text style={styles.notesSnippet} numberOfLines={3}>
                  {meta.cleanNotes}
                </Text>

                {/* Footer Kartu: ID & Tombol Detail */}
                <View style={styles.cardFooter}>
                  <Text style={styles.idText}>
                    ID: {item.id.slice(0, 8)}...
                  </Text>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Buka detail simulasi SOS ${item.caller_name}`}
                    style={styles.actionButton}
                    onPress={() => handleOpenDetail(item)}
                  >
                    <Text style={styles.actionButtonText}>
                      Detail & Status Simulasi
                    </Text>
                    <Ionicons
                      name="arrow-forward"
                      size={13}
                      color={sosColors.primaryDark}
                    />
                  </Pressable>
                </View>
              </View>
            );
          }}
          ListFooterComponent={
            totalPages > 1 ? (
              <View style={styles.paginationRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Halaman sebelumnya"
                  style={[
                    styles.paginationButton,
                    page <= 1 && styles.paginationButtonDisabled,
                  ]}
                  onPress={() => {
                    if (page > 1) void loadRequests(page - 1);
                  }}
                  disabled={page <= 1}
                >
                  <Ionicons
                    name="chevron-back"
                    size={16}
                    color={adminColors.textPrimary}
                  />
                </Pressable>

                <Text style={styles.paginationText}>
                  {page} / {totalPages}
                </Text>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Halaman berikutnya"
                  style={[
                    styles.paginationButton,
                    page >= totalPages && styles.paginationButtonDisabled,
                  ]}
                  onPress={() => {
                    if (page < totalPages) void loadRequests(page + 1);
                  }}
                  disabled={page >= totalPages}
                >
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={adminColors.textPrimary}
                  />
                </Pressable>
              </View>
            ) : undefined
          }
        />
      )}

      {/* Modal Detail & Pembaruan Status Simulasi */}
      <Modal
        visible={isDetailModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setIsDetailModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.modalHeaderTitle} numberOfLines={1}>
                  Detail Simulasi SOS
                </Text>
                <Text style={{ fontSize: 12, color: adminColors.textMuted }}>
                  Mode pemantauan simulasi pembelajaran (tanpa panggilan nyata)
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tutup rincian simulasi SOS"
                style={styles.modalCloseButton}
                onPress={() => setIsDetailModalVisible(false)}
              >
                <Ionicons
                  name="close"
                  size={20}
                  color={adminColors.textPrimary}
                />
              </Pressable>
            </View>

            {selectedSOS ? (() => {
              const meta = parseSOSSimulationMeta(selectedSOS);

              return (
                <ScrollView
                  style={styles.modalScroll}
                  contentContainerStyle={{
                    paddingBottom: Math.max(insets.bottom + 48, 60),
                  }}
                  showsVerticalScrollIndicator={false}
                >
                  {/* Penanda Simulasi Jelas */}
                  <View
                    style={{
                      backgroundColor: '#FFFBEB',
                      borderWidth: 1,
                      borderColor: '#FDE68A',
                      borderRadius: 12,
                      padding: 12,
                      marginBottom: 16,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '800',
                        color: '#B45309',
                        marginBottom: 2,
                      }}
                    >
                      LABEL DATA: SIMULASI PEMBELAJARAN
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: '#78350F',
                        lineHeight: 17,
                      }}
                    >
                      Permintaan ini berasal dari fitur simulasi User. Tidak ada
                      nomor asli yang dihubungi dan tidak ada bantuan fisik yang
                      dikirim.
                    </Text>
                  </View>

                  {/* 1. Identitas & Jalur Bantuan */}
                  <View style={styles.modalSection}>
                    <Text style={styles.modalSectionTitle}>
                      Identitas & Jalur Simulasi
                    </Text>
                    <View style={styles.infoGrid}>
                      <View style={styles.infoGridRow}>
                        <Text style={styles.infoGridLabel}>Identitas User</Text>
                        <Text style={styles.infoGridValue}>
                          {selectedSOS.caller_name}
                        </Text>
                      </View>
                      <View style={styles.infoGridRow}>
                        <Text style={styles.infoGridLabel}>Jalur Bantuan</Text>
                        <Text
                          style={[
                            styles.infoGridValue,
                            { color: adminColors.royalBlue },
                          ]}
                        >
                          {meta.channelLabel}
                        </Text>
                      </View>
                      <View style={styles.infoGridRow}>
                        <Text style={styles.infoGridLabel}>Target Simulasi</Text>
                        <Text style={styles.infoGridValue}>
                          {selectedSOS.family_member_name || '-'}
                        </Text>
                      </View>
                      <View style={styles.infoGridRow}>
                        <Text style={styles.infoGridLabel}>
                          Kategori Skenario
                        </Text>
                        <Text style={styles.infoGridValue}>
                          {getTypeBadge(selectedSOS.emergency_type).label}
                        </Text>
                      </View>
                      <View style={styles.infoGridRow}>
                        <Text style={styles.infoGridLabel}>
                          Waktu Permintaan
                        </Text>
                        <Text style={styles.infoGridValue}>
                          {formatDateTime(selectedSOS.created_at)}
                        </Text>
                      </View>
                      <View style={styles.infoGridRow}>
                        <Text style={styles.infoGridLabel}>Kontak</Text>
                        <Text style={styles.infoGridValue}>
                          Mode Simulasi (Tidak Disimpan / Tidak Dihubungi)
                        </Text>
                      </View>
                    </View>
                  </View>

                  {/* 2. Informasi Lokasi */}
                  <View style={styles.modalSection}>
                    <Text style={styles.modalSectionTitle}>
                      Lokasi Simulasi (Jika Diizinkan User)
                    </Text>
                    <View style={styles.infoGrid}>
                      <View style={{ gap: 4 }}>
                        <Text style={styles.infoGridLabel}>Keterangan:</Text>
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: '700',
                            color: adminColors.textPrimary,
                            lineHeight: 19,
                          }}
                        >
                          {selectedSOS.location_address ||
                            'Lokasi perangkat tidak disertakan pada simulasi ini.'}
                        </Text>
                      </View>
                      {selectedSOS.latitude !== null &&
                      selectedSOS.longitude !== null ? (
                        <View style={styles.infoGridRow}>
                          <Text style={styles.infoGridLabel}>
                            Koordinat Demo
                          </Text>
                          <Text
                            style={[
                              styles.infoGridValue,
                              {
                                fontFamily:
                                  Platform.OS === 'ios' ? 'Menlo' : 'monospace',
                                fontSize: 11.5,
                              },
                            ]}
                          >
                            {Number(selectedSOS.latitude).toFixed(6)},{' '}
                            {Number(selectedSOS.longitude).toFixed(6)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>

                  {/* 3. Rincian Catatan Simulasi */}
                  <View style={styles.modalSection}>
                    <Text style={styles.modalSectionTitle}>
                      Informasi Simulasi Tercatat
                    </Text>
                    <View style={styles.notesDetailCard}>
                      <Text style={styles.notesDetailTitle}>
                        RINGKASAN SIMULASI USER
                      </Text>
                      <Text style={styles.notesDetailBody}>
                        {meta.cleanNotes}
                      </Text>
                    </View>
                  </View>

                  {/* 4. Pembaruan Status Simulasi oleh Admin */}
                  <View style={styles.modalSection}>
                    <Text style={styles.modalSectionTitle}>
                      Pengelolaan Status Simulasi
                    </Text>
                    <View style={styles.actionCard}>
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: '700',
                          color: adminColors.textSecondary,
                          marginBottom: 10,
                        }}
                      >
                        Pilih Status Simulasi (Disimpan ke Supabase):
                      </Text>

                      <View style={styles.statusButtonsGrid}>
                        {(
                          [
                            'active',
                            'responding',
                            'resolved',
                            'cancelled',
                          ] as SOSStatus[]
                        ).map((stat) => {
                          const isCurrent = editStatus === stat;
                          const badge = getStatusBadge(stat);

                          return (
                            <Pressable
                              key={stat}
                              accessibilityRole="button"
                              accessibilityLabel={`Ubah status simulasi ke ${badge.label}`}
                              style={[
                                styles.statusOptionButton,
                                isCurrent && styles.statusOptionButtonActive,
                              ]}
                              onPress={() => {
                                if (editStatus !== stat) {
                                  void triggerSelectionHaptic();
                                }
                                setEditStatus(stat);
                              }}
                            >
                              <Ionicons
                                name={badge.icon}
                                size={16}
                                color={
                                  isCurrent
                                    ? sosColors.primaryDark
                                    : badge.text
                                }
                              />
                              <Text
                                style={[
                                  styles.statusOptionText,
                                  isCurrent && styles.statusOptionTextActive,
                                ]}
                              >
                                {badge.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>

                      <Text style={styles.inputLabel}>
                        Label Layanan Demo Tercatat (Opsional):
                      </Text>
                      <TextInput
                        style={styles.facilityInput}
                        placeholder="Contoh: Ambulans Demo A (SIMULASI)"
                        placeholderTextColor={adminColors.textMuted}
                        value={editFacility}
                        onChangeText={setEditFacility}
                      />

                      <Text style={styles.inputLabel}>
                        Catatan Tinjauan Simulasi Admin:
                      </Text>
                      <TextInput
                        style={styles.responderNotesInput}
                        placeholder="Tuliskan catatan hasil tinjauan simulasi (jangan mengklaim bantuan nyata telah dikirim)..."
                        placeholderTextColor={adminColors.textMuted}
                        multiline
                        value={editResponderNotes}
                        onChangeText={setEditResponderNotes}
                      />

                      {selectedSOS.resolved_at ? (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            marginBottom: 12,
                          }}
                        >
                          <Ionicons
                            name="checkmark-done-circle"
                            size={15}
                            color="#059669"
                          />
                          <Text
                            style={{
                              fontSize: 11.5,
                              color: '#059669',
                              fontWeight: '600',
                            }}
                          >
                            Simulasi ditandai selesai pada:{' '}
                            {formatDateTime(selectedSOS.resolved_at)}
                          </Text>
                        </View>
                      ) : null}

                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Simpan pembaruan status simulasi SOS"
                        style={[
                          styles.saveStatusButton,
                          isSavingStatus && styles.saveStatusButtonDisabled,
                        ]}
                        onPress={() => {
                          void handleSaveStatus();
                        }}
                        disabled={isSavingStatus}
                      >
                        {isSavingStatus ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <>
                            <Ionicons
                              name="save-outline"
                              size={17}
                              color="#FFFFFF"
                            />
                            <Text style={styles.saveStatusButtonText}>
                              Simpan Status Simulasi
                            </Text>
                          </>
                        )}
                      </Pressable>
                    </View>
                  </View>
                </ScrollView>
              );
            })() : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}
