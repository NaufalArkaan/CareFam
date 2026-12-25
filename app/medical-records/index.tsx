import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RECORD_TYPE_CONFIG } from '../../components/medical/MedicalRecordForm';
import { getFamilyMembers } from '../../services/familyService';
import {
  getUserMedicalRecords,
  subscribeMedicalRecords,
} from '../../services/medicalRecordService';
import {
  medicalColors,
  styles,
} from '../../styles/userMedicalRecords.styles';
import type { FamilyMember } from '../../types';
import type { AdminMedicalRecord, RecordType } from '../../types/admin';
import {
  triggerLightImpact,
  triggerSelectionHaptic,
} from '../../utils/haptics';

function getRecordCategoryVisual(type: RecordType) {
  return (
    RECORD_TYPE_CONFIG.find((c) => c.key === type) ??
    RECORD_TYPE_CONFIG[RECORD_TYPE_CONFIG.length - 1]
  );
}

function formatCompactDate(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export default function UserMedicalRecordsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [records, setRecords] = useState<AdminMedicalRecord[]>([]);
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadData = useCallback(
    async (refresh = false) => {
      if (refresh) setIsRefreshing(true);
      else setIsLoading(true);
      setErrorMessage(null);

      try {
        const [members, list] = await Promise.all([
          getFamilyMembers(),
          getUserMedicalRecords(
            selectedMemberId !== 'all' ? selectedMemberId : undefined
          ),
        ]);
        setFamilyMembers(members);
        setRecords(list);
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data rekam medis.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [selectedMemberId]
  );

  useFocusEffect(
    useCallback(() => {
      void loadData(false);
    }, [loadData])
  );

  useEffect(() => {
    return subscribeMedicalRecords(() => {
      void loadData(false);
    });
  }, [loadData]);

  const filteredRecords = useMemo(() => {
    return records.filter((rec) => {
      if (selectedType !== 'all' && rec.record_type !== selectedType) {
        return false;
      }
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        rec.title.toLowerCase().includes(q) ||
        rec.patient_name.toLowerCase().includes(q) ||
        Boolean(
          rec.doctor_or_facility &&
            rec.doctor_or_facility.toLowerCase().includes(q)
        )
      );
    });
  }, [records, selectedType, searchQuery]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  return (
    <View style={styles.container}>
      {/* Header Soft Gradient Modern */}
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

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tambah Rekam Medis"
              style={({ pressed }) => [
                styles.headerAddCircleBtn,
                pressed && { opacity: 0.85 },
              ]}
              onPress={() => {
                void triggerLightImpact();
                router.push('/medical-records/add');
              }}
            >
              <Ionicons name="add" size={22} color="#FFFFFF" />
            </Pressable>
          </View>

          <Text style={styles.headerTitle}>Rekam Medis</Text>
          <Text style={styles.headerSubtitle}>
            Arsip kesehatan keluarga tersimpan privat dan aman.
          </Text>

          <View style={styles.searchBar}>
            <Ionicons
              name="search-outline"
              size={18}
              color={medicalColors.mutedLight}
            />
            <TextInput
              style={styles.searchInput}
              placeholder="Cari pemeriksaan, pasien, atau faskes..."
              placeholderTextColor={medicalColors.mutedLight}
              value={searchQuery}
              onChangeText={setSearchQuery}
              returnKeyType="search"
            />
            {searchQuery.length > 0 ? (
              <Pressable onPress={() => setSearchQuery('')}>
                <Ionicons
                  name="close-circle"
                  size={18}
                  color={medicalColors.mutedLight}
                />
              </Pressable>
            ) : null}
          </View>
        </LinearGradient>
      </View>

      {/* Filter Chips */}
      <View style={styles.filtersSection}>
        {familyMembers.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScroll}
          >
            <Pressable
              style={[
                styles.chip,
                selectedMemberId === 'all' && styles.chipSelected,
              ]}
              onPress={() => {
                void triggerSelectionHaptic();
                setSelectedMemberId('all');
              }}
            >
              <Text
                style={[
                  styles.chipText,
                  selectedMemberId === 'all' && styles.chipTextSelected,
                ]}
              >
                Semua Anggota
              </Text>
            </Pressable>
            {familyMembers.map((fm) => {
              const selected = selectedMemberId === fm.id;
              return (
                <Pressable
                  key={fm.id}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => {
                    void triggerSelectionHaptic();
                    setSelectedMemberId(fm.id);
                  }}
                >
                  <Ionicons
                    name="person-outline"
                    size={12}
                    color={selected ? '#FFFFFF' : medicalColors.muted}
                  />
                  <Text
                    style={[
                      styles.chipText,
                      selected && styles.chipTextSelected,
                    ]}
                  >
                    {fm.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterScroll}
        >
          <Pressable
            style={[styles.chip, selectedType === 'all' && styles.chipSelected]}
            onPress={() => {
              void triggerSelectionHaptic();
              setSelectedType('all');
            }}
          >
            <Text
              style={[
                styles.chipText,
                selectedType === 'all' && styles.chipTextSelected,
              ]}
            >
              Semua Jenis
            </Text>
          </Pressable>
          {RECORD_TYPE_CONFIG.map((cfg) => {
            const selected = selectedType === cfg.key;
            return (
              <Pressable
                key={cfg.key}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => {
                  void triggerSelectionHaptic();
                  setSelectedType(cfg.key);
                }}
              >
                <Ionicons
                  name={cfg.icon}
                  size={13}
                  color={selected ? '#FFFFFF' : cfg.color}
                />
                <Text
                  style={[styles.chipText, selected && styles.chipTextSelected]}
                >
                  {cfg.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Compact List */}
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 24, 32) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void loadData(true);
            }}
            colors={[medicalColors.secondary]}
            tintColor={medicalColors.secondary}
          />
        }
      >
        <View style={styles.summaryMetaRow}>
          <Text style={styles.summaryMetaText}>
            {filteredRecords.length} berkas medis
          </Text>
        </View>

        {isLoading && !isRefreshing ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={medicalColors.secondary} />
            <Text style={styles.stateDesc}>Memuat arsip rekam medis...</Text>
          </View>
        ) : errorMessage ? (
          <View style={styles.stateCard}>
            <View
              style={[
                styles.stateIconCircle,
                { backgroundColor: medicalColors.dangerBg },
              ]}
            >
              <Ionicons
                name="alert-circle-outline"
                size={26}
                color={medicalColors.danger}
              />
            </View>
            <Text style={styles.stateTitle}>Gagal Memuat Data</Text>
            <Text style={styles.stateDesc}>{errorMessage}</Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => {
                void loadData(false);
              }}
            >
              <Text style={styles.primaryBtnText}>Coba Lagi</Text>
            </Pressable>
          </View>
        ) : filteredRecords.length === 0 ? (
          <View style={styles.stateCard}>
            <View style={styles.stateIconCircle}>
              <Ionicons
                name="document-text-outline"
                size={26}
                color={medicalColors.secondary}
              />
            </View>
            <Text style={styles.stateTitle}>Belum Ada Rekam Medis</Text>
            <Text style={styles.stateDesc}>
              Tambahkan hasil lab, resep obat, atau catatan kontrol keluarga Anda.
            </Text>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => router.push('/medical-records/add')}
            >
              <Ionicons name="add" size={16} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>Tambah Rekam Medis</Text>
            </Pressable>
          </View>
        ) : (
          filteredRecords.map((item) => {
            const visual = getRecordCategoryVisual(item.record_type);
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={`Lihat rincian ${item.title}`}
                style={({ pressed }) => [
                  styles.compactRecordCard,
                  pressed && { opacity: 0.9 },
                ]}
                onPress={() => {
                  void triggerLightImpact();
                  router.push({
                    pathname: '/medical-records/[id]',
                    params: { id: item.id },
                  });
                }}
              >
                <View
                  style={[
                    styles.recordIconTile,
                    { backgroundColor: visual.bg },
                  ]}
                >
                  <Ionicons name={visual.icon} size={21} color={visual.color} />
                </View>

                <View style={styles.recordCardBody}>
                  <View style={styles.recordCardTopRow}>
                    <View
                      style={[
                        styles.recordTypePill,
                        { backgroundColor: visual.bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.recordTypePillText,
                          { color: visual.color },
                        ]}
                      >
                        {visual.label}
                      </Text>
                    </View>
                    <Text style={styles.recordDateText}>
                      {formatCompactDate(item.record_date)}
                    </Text>
                  </View>

                  <Text style={styles.recordTitleText} numberOfLines={1}>
                    {item.title}
                  </Text>

                  <View style={styles.recordSubRow}>
                    <Text style={styles.recordPatientText} numberOfLines={1}>
                      {item.patient_name}
                      {item.doctor_or_facility
                        ? ` • ${item.doctor_or_facility}`
                        : ''}
                    </Text>
                    {item.attachment_url ? (
                      <View style={styles.attachmentChip}>
                        <Ionicons
                          name="attach"
                          size={11}
                          color={medicalColors.secondary}
                        />
                        <Text style={styles.attachmentChipText}>Berkas</Text>
                      </View>
                    ) : null}
                  </View>
                </View>

                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={medicalColors.mutedLight}
                />
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}
