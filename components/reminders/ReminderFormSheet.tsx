import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { FamilyGroupSummary } from '../../services/familyService';
import {
  getDeviceTimezone,
  getLocalDateString,
  parseLocalDate,
  parseTimeHHMM,
} from '../../services/healthReminderService';
import type { FamilyMember } from '../../types';
import {
  CreateHealthReminderInput,
  DEFAULT_DAY_BEFORE_HOUR,
  DEFAULT_DAY_BEFORE_MINUTE,
  DEFAULT_NOTIFICATION_OFFSETS,
  HealthReminderCategory,
  HealthReminderFrequency,
  HealthReminderItem,
  HealthReminderRecipientMode,
  HealthReminderScope,
  isDayBasedOffset,
  REMINDER_CATEGORIES,
  REMINDER_FREQUENCIES,
  REMINDER_OFFSET_OPTIONS,
  ReminderNotificationOffsetKey,
} from '../../types/healthReminder';
import { ExactTimePicker } from '../common/ExactTimePicker';

export interface ReminderFormSheetProps {
  visible: boolean;
  mode: 'create' | 'edit';
  activeUserId: string;
  initialItem?: HealthReminderItem | null;
  initialDate?: string | null;
  familyMembers: readonly FamilyMember[];
  familyGroups: readonly FamilyGroupSummary[];
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (input: CreateHealthReminderInput) => Promise<void>;
}

type AudienceChoice = 'self' | 'selected' | 'all';

const QUICK_TIMES = ['07:00', '12:00', '18:00', '20:00'] as const;

const AUDIENCE_OPTIONS: ReadonlyArray<{
  key: AudienceChoice;
  label: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  {
    key: 'self',
    label: 'Diri Sendiri',
    description: 'Hanya terlihat dan berbunyi untuk Anda',
    icon: 'person-outline',
  },
  {
    key: 'selected',
    label: 'Anggota Tertentu',
    description: 'Pilih anggota keluarga yang ingin diingatkan',
    icon: 'people-outline',
  },
  {
    key: 'all',
    label: 'Seluruh Keluarga',
    description: 'Berlaku untuk semua anggota aktif di grup keluarga',
    icon: 'home-outline',
  },
];

function addDaysToLocalDate(baseDateStr: string, deltaDays: number): string {
  const base = parseLocalDate(baseDateStr) ?? new Date();
  const next = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + deltaDays
  );
  return getLocalDateString(next);
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'K';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export const ReminderFormSheet: React.FC<ReminderFormSheetProps> = ({
  visible,
  mode,
  activeUserId,
  initialItem,
  initialDate,
  familyMembers,
  familyGroups,
  isSubmitting,
  onClose,
  onSubmit,
}) => {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale } =
    useWindowDimensions();

  const [backdropHeight, setBackdropHeight] = useState<number>(0);
  const [keyboardHeight, setKeyboardHeight] = useState<number>(0);
  const fullBackdropHeightRef = React.useRef<number>(0);

  useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      return;
    }
    if (Platform.OS === 'web') return;

    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  const handleBackdropLayout = (event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    if (nextHeight <= 0) return;
    setBackdropHeight(nextHeight);
    if (keyboardHeight === 0) {
      fullBackdropHeightRef.current = Math.max(
        fullBackdropHeightRef.current,
        nextHeight
      );
    }
  };

  const isWideLayout = windowWidth >= 600 && fontScale <= 1.15;
  const isCompactWidth = windowWidth < 360 || fontScale > 1.15;
  const horizontalPad = isCompactWidth ? 16 : 20;
  const isKeyboardVisible = keyboardHeight > 0;

  // Pada Android, Modal sering otomatis mengecil (adjustResize) saat keyboard tampil.
  // Deteksi apakah Modal sudah mengecil agar tidak terjadi penyusutan ganda (double-shrink).
  const androidWindowAlreadyResized =
    Platform.OS === 'android' &&
    isKeyboardVisible &&
    fullBackdropHeightRef.current > 0 &&
    backdropHeight > 0 &&
    fullBackdropHeightRef.current - backdropHeight > keyboardHeight * 0.35;

  const extraAndroidBottomPad =
    Platform.OS === 'android' &&
    isKeyboardVisible &&
    !androidWindowAlreadyResized
      ? keyboardHeight
      : 0;

  const measuredHeight = backdropHeight > 0 ? backdropHeight : windowHeight;
  const usableHeight = Math.max(260, measuredHeight - extraAndroidBottomPad);
  const topClearance = Math.max(insets.top + 12, 24);
  const maxAvailableSheetHeight = Math.max(240, usableHeight - topClearance);
  const sheetHeight = isWideLayout
    ? Math.min(maxAvailableSheetHeight, 780)
    : isKeyboardVisible
      ? maxAvailableSheetHeight
      : Math.min(maxAvailableSheetHeight, Math.round(usableHeight * 0.92));

  const [title, setTitle] = useState('');
  const [audienceChoice, setAudienceChoice] = useState<AudienceChoice>('self');
  const [selectedFamilyId, setSelectedFamilyId] = useState<string | null>(null);
  const [selectedRecipientUserIds, setSelectedRecipientUserIds] = useState<
    string[]
  >([]);
  const [familyMemberId, setFamilyMemberId] = useState<string | null>(null);
  const [familyMemberName, setFamilyMemberName] = useState<string>('Pribadi');
  const [isSubjectPickerOpen, setIsSubjectPickerOpen] =
    useState<boolean>(false);
  const [category, setCategory] = useState<HealthReminderCategory>('medication');
  const [dateStr, setDateStr] = useState<string>(getLocalDateString());
  const [hour, setHour] = useState<number>(8);
  const [minute, setMinute] = useState<number>(0);
  const [frequency, setFrequency] = useState<HealthReminderFrequency>('daily');
  const [selectedOffsets, setSelectedOffsets] = useState<
    ReminderNotificationOffsetKey[]
  >([...DEFAULT_NOTIFICATION_OFFSETS]);
  const [dayBeforeHour, setDayBeforeHour] = useState<number>(
    DEFAULT_DAY_BEFORE_HOUR
  );
  const [dayBeforeMinute, setDayBeforeMinute] = useState<number>(
    DEFAULT_DAY_BEFORE_MINUTE
  );
  const [customOffsetInput, setCustomOffsetInput] = useState<string>('45');
  const [notes, setNotes] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const hasFamilyGroup = familyGroups.length > 0;

  const membersInSelectedGroup = useMemo(() => {
    if (!selectedFamilyId) return [];
    return familyMembers.filter((m) => m.familyId === selectedFamilyId);
  }, [familyMembers, selectedFamilyId]);

  const linkedRecipientsInGroup = useMemo(
    () =>
      membersInSelectedGroup.filter(
        (m): m is FamilyMember & { userId: string } =>
          typeof m.userId === 'string' && m.userId.trim().length > 0
      ),
    [membersInSelectedGroup]
  );

  const selectedSubjectLabel = useMemo(() => {
    if (!familyMemberId) return 'Sesuai penerima';
    const found = membersInSelectedGroup.find((m) => m.id === familyMemberId);
    return found ? found.name : familyMemberName || 'Sesuai penerima';
  }, [familyMemberId, familyMemberName, membersInSelectedGroup]);

  useEffect(() => {
    if (!visible) return;
    setValidationError(null);
    setIsSubjectPickerOpen(false);

    const defaultGroupId = familyGroups[0]?.id ?? null;

    if (mode === 'edit' && initialItem) {
      setTitle(initialItem.title);
      if (initialItem.scope === 'family') {
        setAudienceChoice(
          initialItem.recipientMode === 'all' ? 'all' : 'selected'
        );
        setSelectedFamilyId(initialItem.familyId ?? defaultGroupId);
        setSelectedRecipientUserIds(
          initialItem.recipients.map((r) => r.recipientUserId)
        );
      } else {
        setAudienceChoice('self');
        setSelectedFamilyId(defaultGroupId);
        setSelectedRecipientUserIds([]);
      }
      setFamilyMemberId(initialItem.familyMemberId);
      setFamilyMemberName(initialItem.familyMemberName || 'Pribadi');
      setCategory(initialItem.category);
      setDateStr(initialItem.date || getLocalDateString());
      const parsedTime = parseTimeHHMM(initialItem.time);
      setHour(parsedTime.hour);
      setMinute(parsedTime.minute);
      setFrequency(initialItem.frequency);
      setSelectedOffsets(
        initialItem.notificationOffsets &&
          initialItem.notificationOffsets.length > 0
          ? [...initialItem.notificationOffsets]
          : [...DEFAULT_NOTIFICATION_OFFSETS]
      );
      setDayBeforeHour(initialItem.dayBeforeHour ?? DEFAULT_DAY_BEFORE_HOUR);
      setDayBeforeMinute(
        initialItem.dayBeforeMinute ?? DEFAULT_DAY_BEFORE_MINUTE
      );
      setCustomOffsetInput(
        initialItem.customOffsetMinutes
          ? String(initialItem.customOffsetMinutes)
          : '45'
      );
      setNotes(initialItem.notes ?? '');
    } else {
      const defaultTarget = new Date(Date.now() + 2 * 60_000);
      const prefillDate =
        initialDate && parseLocalDate(initialDate)
          ? initialDate
          : getLocalDateString(defaultTarget);
      setTitle('');
      setAudienceChoice('self');
      setSelectedFamilyId(defaultGroupId);
      setSelectedRecipientUserIds([]);
      setFamilyMemberId(null);
      setFamilyMemberName('Pribadi');
      setCategory('medication');
      setDateStr(prefillDate);
      setHour(defaultTarget.getHours());
      setMinute(defaultTarget.getMinutes());
      setFrequency(initialDate ? 'once' : 'daily');
      setSelectedOffsets([...DEFAULT_NOTIFICATION_OFFSETS]);
      setDayBeforeHour(DEFAULT_DAY_BEFORE_HOUR);
      setDayBeforeMinute(DEFAULT_DAY_BEFORE_MINUTE);
      setCustomOffsetInput('45');
      setNotes('');
    }
  }, [visible, mode, initialItem, initialDate, familyGroups]);

  const handleSelectAudience = (nextChoice: AudienceChoice) => {
    if (nextChoice !== 'self' && !hasFamilyGroup) {
      setValidationError(
        'Buat atau gabung grup keluarga di menu Keluarga terlebih dahulu.'
      );
      return;
    }
    setValidationError(null);
    setAudienceChoice(nextChoice);
    setIsSubjectPickerOpen(false);

    if (nextChoice === 'self') {
      setFamilyMemberId(null);
      setFamilyMemberName('Pribadi');
      setSelectedRecipientUserIds([]);
    } else {
      const targetGroupId = selectedFamilyId ?? familyGroups[0]?.id ?? null;
      setSelectedFamilyId(targetGroupId);
      if (familyMemberName === 'Pribadi') {
        setFamilyMemberName('Keluarga');
      }
    }
  };

  const toggleRecipientUser = (recipientUserId: string) => {
    setSelectedRecipientUserIds((prev) =>
      prev.includes(recipientUserId)
        ? prev.filter((id) => id !== recipientUserId)
        : [...prev, recipientUserId]
    );
  };

  const toggleOffset = (key: ReminderNotificationOffsetKey) => {
    setSelectedOffsets((prev) => {
      if (prev.includes(key)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== key);
      }
      return [...prev, key];
    });
  };

  const hasDayBeforeSelected = selectedOffsets.some(isDayBasedOffset);
  const hasCustomSelected = selectedOffsets.includes('custom');

  const handleSave = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setValidationError('Nama pengingat wajib diisi.');
      return;
    }
    if (!parseLocalDate(dateStr)) {
      setValidationError(
        'Format tanggal harus YYYY-MM-DD (contoh: 2026-12-28).'
      );
      return;
    }

    const scope: HealthReminderScope =
      audienceChoice === 'self' ? 'personal' : 'family';
    const recipientMode: HealthReminderRecipientMode =
      audienceChoice === 'self'
        ? 'self'
        : audienceChoice === 'all'
          ? 'all'
          : 'selected';

    if (scope === 'family' && !selectedFamilyId) {
      setValidationError('Pilih grup keluarga terlebih dahulu.');
      return;
    }

    const validGroupUserIds = new Set(
      linkedRecipientsInGroup.map((m) => m.userId)
    );
    const cleanedRecipientUserIds =
      recipientMode === 'selected'
        ? selectedRecipientUserIds.filter((uid) => validGroupUserIds.has(uid))
        : [];

    if (recipientMode === 'selected' && cleanedRecipientUserIds.length === 0) {
      setValidationError(
        'Pilih minimal satu anggota keluarga penerima pengingat.'
      );
      return;
    }

    let parsedCustomMinutes: number | null = null;
    if (hasCustomSelected) {
      const num = Number.parseInt(customOffsetInput.replace(/\D/g, ''), 10);
      if (!Number.isFinite(num) || num < 1 || num > 43200) {
        setValidationError(
          'Waktu pemberitahuan khusus harus antara 1 sampai 43.200 menit sebelum jadwal.'
        );
        return;
      }
      parsedCustomMinutes = num;
    }

    const effectiveOffsets =
      frequency === 'daily'
        ? selectedOffsets.filter((key) => !isDayBasedOffset(key))
        : selectedOffsets;

    const finalOffsets: ReminderNotificationOffsetKey[] =
      effectiveOffsets.length > 0
        ? effectiveOffsets
        : [...DEFAULT_NOTIFICATION_OFFSETS];

    const recipientMemberIdByUserId: Record<string, string | null> = {};
    for (const member of linkedRecipientsInGroup) {
      recipientMemberIdByUserId[member.userId] = member.id;
    }

    const effectiveSubjectMemberId =
      scope === 'family' &&
      familyMemberId &&
      membersInSelectedGroup.some((m) => m.id === familyMemberId)
        ? familyMemberId
        : null;

    const effectiveSubjectName =
      scope === 'personal'
        ? 'Pribadi'
        : effectiveSubjectMemberId
          ? familyMemberName
          : recipientMode === 'all'
            ? 'Seluruh Keluarga'
            : cleanedRecipientUserIds.length === 1
              ? linkedRecipientsInGroup.find(
                  (m) => m.userId === cleanedRecipientUserIds[0]
                )?.name ?? 'Anggota Keluarga'
              : `${cleanedRecipientUserIds.length} Anggota Keluarga`;

    setValidationError(null);
    const formattedTime = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;

    try {
      await onSubmit({
        title: cleanTitle,
        scope,
        recipientMode,
        familyId: scope === 'family' ? selectedFamilyId : null,
        recipientUserIds: cleanedRecipientUserIds,
        recipientMemberIdByUserId,
        familyMemberId: effectiveSubjectMemberId,
        familyMemberName: effectiveSubjectName,
        category,
        date: dateStr.trim(),
        time: formattedTime,
        frequency,
        timezone: getDeviceTimezone(),
        notes: notes.trim() || null,
        isActive: initialItem?.isActive ?? true,
        notificationOffsets: finalOffsets,
        dayBeforeHour,
        dayBeforeMinute,
        customOffsetMinutes: parsedCustomMinutes,
      });
    } catch (err: unknown) {
      setValidationError(
        err instanceof Error ? err.message : 'Gagal menyimpan pengingat.'
      );
    }
  };

  const todayStr = getLocalDateString();
  const tomorrowStr = addDaysToLocalDate(todayStr, 1);
  const nextWeekStr = addDaysToLocalDate(todayStr, 7);

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        onLayout={handleBackdropLayout}
        style={[
          styles.backdrop,
          isWideLayout && styles.backdropCentered,
          extraAndroidBottomPad > 0 && { paddingBottom: extraAndroidBottomPad },
        ]}
      >
        <Pressable
          style={styles.backdropDismiss}
          onPress={onClose}
          accessibilityLabel="Tutup jendela pengingat"
        />

        <KeyboardAvoidingView
          style={[
            styles.sheetWrapper,
            isWideLayout && styles.sheetWrapperWide,
          ]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View
            style={[
              styles.sheetContainer,
              isWideLayout && styles.sheetContainerWide,
              { height: sheetHeight },
            ]}
          >
          {/* Header Tetap */}
          <View style={[styles.sheetHeaderWrap, { paddingHorizontal: horizontalPad }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                {mode === 'edit' ? 'Edit Pengingat' : 'Tambah Pengingat'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tutup form pengingat"
                hitSlop={10}
                onPress={onClose}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color="#0B2039" />
              </Pressable>
            </View>
          </View>

          {/* Konten Scrollable */}
          <ScrollView
            style={styles.scrollArea}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[
              styles.formScroll,
              { paddingHorizontal: horizontalPad },
            ]}
          >
            {validationError ? (
              <View style={styles.errorBox}>
                <Ionicons
                  name="alert-circle-outline"
                  size={17}
                  color="#DC2626"
                />
                <Text style={styles.errorText}>{validationError}</Text>
              </View>
            ) : null}

            {/* 1. Nama Pengingat */}
            <View style={styles.sectionBlock}>
              <Text style={styles.fieldLabel}>Nama Pengingat</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Contoh: Minum obat rutin atau kontrol poli"
                placeholderTextColor="#8A9BB0"
                value={title}
                onChangeText={setTitle}
                maxLength={100}
                editable={!isSubmitting}
              />
            </View>

            {/* 2. Penerima Pengingat (Responsif: Vertical Compact List di HP, 3 Kolom di Layar Lebar) */}
            <View style={styles.sectionBlock}>
              <Text style={styles.fieldLabel}>Penerima Pengingat</Text>

              <View
                style={
                  isWideLayout
                    ? styles.audienceGridWide
                    : styles.audienceListCard
                }
              >
                {AUDIENCE_OPTIONS.map((opt, idx) => {
                  const selected = audienceChoice === opt.key;
                  const disabled = opt.key !== 'self' && !hasFamilyGroup;
                  const isLast = idx === AUDIENCE_OPTIONS.length - 1;

                  return (
                    <Pressable
                      key={opt.key}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, disabled }}
                      disabled={isSubmitting}
                      onPress={() => handleSelectAudience(opt.key)}
                      style={[
                        isWideLayout
                          ? styles.audienceCardWide
                          : styles.audienceRowItem,
                        !isWideLayout && !isLast && styles.rowHairline,
                        selected &&
                          (isWideLayout
                            ? styles.audienceCardWideSelected
                            : styles.audienceRowItemSelected),
                        disabled && styles.itemDisabled,
                      ]}
                    >
                      {isWideLayout ? (
                        <>
                          <View style={styles.audienceWideTopRow}>
                            <View
                              style={[
                                styles.audienceIconBox,
                                selected && styles.audienceIconBoxSelected,
                              ]}
                            >
                              <Ionicons
                                name={opt.icon}
                                size={16}
                                color={selected ? '#FFFFFF' : '#3878B8'}
                              />
                            </View>
                            <Ionicons
                              name={
                                selected ? 'checkmark-circle' : 'ellipse-outline'
                              }
                              size={20}
                              color={selected ? '#0B2039' : '#CBD5E1'}
                            />
                          </View>
                          <View style={styles.audienceTextColWide}>
                            <Text
                              style={[
                                styles.audienceTitle,
                                selected && styles.audienceTitleSelected,
                              ]}
                            >
                              {opt.label}
                            </Text>
                            <Text style={styles.audienceDesc}>
                              {opt.description}
                            </Text>
                          </View>
                        </>
                      ) : (
                        <>
                          <View
                            style={[
                              styles.audienceIconBox,
                              selected && styles.audienceIconBoxSelected,
                            ]}
                          >
                            <Ionicons
                              name={opt.icon}
                              size={16}
                              color={selected ? '#FFFFFF' : '#3878B8'}
                            />
                          </View>

                          <View style={styles.audienceTextCol}>
                            <Text
                              style={[
                                styles.audienceTitle,
                                selected && styles.audienceTitleSelected,
                              ]}
                            >
                              {opt.label}
                            </Text>
                            <Text style={styles.audienceDesc}>
                              {opt.description}
                            </Text>
                          </View>

                          <Ionicons
                            name={
                              selected ? 'checkmark-circle' : 'ellipse-outline'
                            }
                            size={20}
                            color={selected ? '#0B2039' : '#CBD5E1'}
                          />
                        </>
                      )}
                    </Pressable>
                  );
                })}
              </View>

              {!hasFamilyGroup ? (
                <Text style={styles.helperNote}>
                  Buat atau gabung grup keluarga di menu Keluarga untuk mengirim
                  pengingat ke anggota keluarga.
                </Text>
              ) : null}

              {/* Pilih Grup Keluarga (bila punya >1 grup) */}
              {audienceChoice !== 'self' && familyGroups.length > 1 ? (
                <View style={styles.subPanel}>
                  <Text style={styles.subPanelTitle}>Grup Keluarga</Text>
                  <View style={styles.wrapChips}>
                    {familyGroups.map((grp) => {
                      const active = grp.id === selectedFamilyId;
                      return (
                        <Pressable
                          key={grp.id}
                          style={[styles.chip, active && styles.chipSelected]}
                          onPress={() => {
                            setSelectedFamilyId(grp.id);
                            setSelectedRecipientUserIds([]);
                            setFamilyMemberId(null);
                            setIsSubjectPickerOpen(false);
                          }}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              active && styles.chipTextSelected,
                            ]}
                          >
                            {grp.familyName}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Daftar Penerima Compact (Khusus Anggota Tertentu) */}
              {audienceChoice === 'selected' ? (
                <View style={styles.subPanel}>
                  <View style={styles.subPanelHeader}>
                    <Text style={styles.subPanelTitle}>
                      Pilih Anggota Penerima
                    </Text>
                    <Text style={styles.countBadgeText}>
                      {selectedRecipientUserIds.length} dipilih
                    </Text>
                  </View>

                  {linkedRecipientsInGroup.length === 0 ? (
                    <Text style={styles.emptyPanelText}>
                      Belum ada anggota dengan akun terhubung di grup ini.
                    </Text>
                  ) : (
                    <View style={styles.compactListBox}>
                      {linkedRecipientsInGroup.map((member, idx) => {
                        const isChecked = selectedRecipientUserIds.includes(
                          member.userId
                        );
                        const isSelf = member.userId === activeUserId;
                        const isLast = idx === linkedRecipientsInGroup.length - 1;

                        return (
                          <Pressable
                            key={member.id}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: isChecked }}
                            onPress={() => toggleRecipientUser(member.userId)}
                            style={[
                              styles.recipientRow,
                              !isLast && styles.rowHairline,
                              isChecked && styles.recipientRowSelected,
                            ]}
                          >
                            <View
                              style={[
                                styles.recipientAvatar,
                                isChecked && styles.recipientAvatarSelected,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.recipientAvatarText,
                                  isChecked && styles.recipientAvatarTextSelected,
                                ]}
                              >
                                {getInitials(member.name)}
                              </Text>
                            </View>

                            <View style={styles.recipientInfo}>
                              <View style={styles.recipientNameLine}>
                                <Text style={styles.recipientName}>
                                  {member.name}
                                </Text>
                                {isSelf ? (
                                  <View style={styles.selfBadge}>
                                    <Text style={styles.selfBadgeText}>Saya</Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text style={styles.recipientRel}>
                                {member.relationship}
                              </Text>
                            </View>

                            <Ionicons
                              name={isChecked ? 'checkbox' : 'square-outline'}
                              size={20}
                              color={isChecked ? '#0B2039' : '#94A3B8'}
                            />
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </View>
              ) : null}

              {/* Subjek Pengingat — Dropdown / Expandable List (Menampilkan Seluruh Anggota Tanpa Clipping) */}
              {audienceChoice !== 'self' && membersInSelectedGroup.length > 0 ? (
                <View style={styles.subPanel}>
                  <View style={styles.subPanelHeader}>
                    <Text style={styles.subPanelTitle}>Subjek Pengingat</Text>
                    <Text style={styles.fieldHint}>Opsional</Text>
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isSubjectPickerOpen }}
                    onPress={() =>
                      setIsSubjectPickerOpen((prev) => !prev)
                    }
                    style={styles.dropdownTrigger}
                  >
                    <View style={styles.dropdownTriggerLeft}>
                      <Ionicons
                        name="person-circle-outline"
                        size={18}
                        color="#3878B8"
                      />
                      <Text style={styles.dropdownTriggerText}>
                        {selectedSubjectLabel}
                      </Text>
                    </View>
                    <Ionicons
                      name={isSubjectPickerOpen ? 'chevron-up' : 'chevron-down'}
                      size={18}
                      color="#53687E"
                    />
                  </Pressable>

                  {isSubjectPickerOpen ? (
                    <View style={styles.compactListBox}>
                      <Pressable
                        accessibilityRole="radio"
                        accessibilityState={{ selected: familyMemberId === null }}
                        onPress={() => {
                          setFamilyMemberId(null);
                          setFamilyMemberName('Keluarga');
                          setIsSubjectPickerOpen(false);
                        }}
                        style={[
                          styles.subjectOptionRow,
                          styles.rowHairline,
                          familyMemberId === null && styles.recipientRowSelected,
                        ]}
                      >
                        <View style={styles.recipientInfo}>
                          <Text style={styles.recipientName}>
                            Sesuai penerima
                          </Text>
                          <Text style={styles.recipientRel}>
                            Tidak terikat satu anggota khusus
                          </Text>
                        </View>
                        <Ionicons
                          name={
                            familyMemberId === null
                              ? 'checkmark-circle'
                              : 'ellipse-outline'
                          }
                          size={19}
                          color={
                            familyMemberId === null ? '#0B2039' : '#CBD5E1'
                          }
                        />
                      </Pressable>

                      {membersInSelectedGroup.map((member, idx) => {
                        const selected = familyMemberId === member.id;
                        const isLast = idx === membersInSelectedGroup.length - 1;
                        return (
                          <Pressable
                            key={member.id}
                            accessibilityRole="radio"
                            accessibilityState={{ selected }}
                            onPress={() => {
                              setFamilyMemberId(member.id);
                              setFamilyMemberName(member.name);
                              setIsSubjectPickerOpen(false);
                            }}
                            style={[
                              styles.subjectOptionRow,
                              !isLast && styles.rowHairline,
                              selected && styles.recipientRowSelected,
                            ]}
                          >
                            <View style={styles.recipientAvatar}>
                              <Text style={styles.recipientAvatarText}>
                                {getInitials(member.name)}
                              </Text>
                            </View>
                            <View style={styles.recipientInfo}>
                              <Text style={styles.recipientName}>
                                {member.name}
                              </Text>
                              <Text style={styles.recipientRel}>
                                {member.relationship}
                              </Text>
                            </View>
                            <Ionicons
                              name={
                                selected
                                  ? 'checkmark-circle'
                                  : 'ellipse-outline'
                              }
                              size={19}
                              color={selected ? '#0B2039' : '#CBD5E1'}
                            />
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* 3. Kategori */}
            <View style={styles.sectionBlock}>
              <Text style={styles.fieldLabel}>Kategori</Text>
              <View style={styles.wrapChips}>
                {REMINDER_CATEGORIES.map((cat) => {
                  const selected = category === cat.key;
                  return (
                    <Pressable
                      key={cat.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setCategory(cat.key)}
                      style={[styles.chip, selected && styles.chipSelected]}
                    >
                      <Ionicons
                        name={cat.icon}
                        size={14}
                        color={selected ? '#FFFFFF' : cat.tint}
                      />
                      <Text
                        style={[
                          styles.chipText,
                          selected && styles.chipTextSelected,
                        ]}
                      >
                        {cat.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* 4. Tanggal & Waktu */}
            <View style={styles.sectionBlock}>
              <Text style={styles.fieldLabel}>Tanggal</Text>
              <View style={styles.dateRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Mundurkan satu hari"
                  style={styles.stepSquare}
                  onPress={() =>
                    setDateStr((prev) => addDaysToLocalDate(prev, -1))
                  }
                >
                  <Ionicons name="chevron-back" size={16} color="#0B2039" />
                </Pressable>
                <TextInput
                  style={[styles.textInput, styles.dateInput]}
                  value={dateStr}
                  onChangeText={setDateStr}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor="#8A9BB0"
                  editable={!isSubmitting}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Majukan satu hari"
                  style={styles.stepSquare}
                  onPress={() =>
                    setDateStr((prev) => addDaysToLocalDate(prev, 1))
                  }
                >
                  <Ionicons name="chevron-forward" size={16} color="#0B2039" />
                </Pressable>
              </View>

              <View style={styles.quickPresetsRow}>
                {[
                  { label: 'Hari Ini', value: todayStr },
                  { label: 'Besok', value: tomorrowStr },
                  { label: '+7 Hari', value: nextWeekStr },
                ].map((preset) => {
                  const active = dateStr === preset.value;
                  return (
                    <Pressable
                      key={preset.label}
                      style={[
                        styles.smallPill,
                        active && styles.smallPillSelected,
                      ]}
                      onPress={() => setDateStr(preset.value)}
                    >
                      <Text
                        style={[
                          styles.smallPillText,
                          active && styles.smallPillTextSelected,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, styles.subFieldSpacing]}>
                Waktu (Format 24 Jam)
              </Text>
              <ExactTimePicker
                hour={hour}
                minute={minute}
                disabled={isSubmitting}
                accessibilityLabelPrefix="Waktu pengingat"
                onChange={(nextH, nextM) => {
                  setHour(nextH);
                  setMinute(nextM);
                }}
              />

              <View style={styles.quickPresetsRow}>
                {QUICK_TIMES.map((preset) => {
                  const parsed = parseTimeHHMM(preset);
                  const active = parsed.hour === hour && parsed.minute === minute;
                  return (
                    <Pressable
                      key={preset}
                      style={[
                        styles.smallPill,
                        active && styles.smallPillSelected,
                      ]}
                      onPress={() => {
                        setHour(parsed.hour);
                        setMinute(parsed.minute);
                      }}
                    >
                      <Text
                        style={[
                          styles.smallPillText,
                          active && styles.smallPillTextSelected,
                        ]}
                      >
                        {preset}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* 5. Pengulangan */}
            <View style={styles.sectionBlock}>
              <Text style={styles.fieldLabel}>Pengulangan</Text>
              <View
                style={[
                  styles.frequencyRow,
                  isCompactWidth && styles.frequencyRowWrap,
                ]}
              >
                {REMINDER_FREQUENCIES.map((freq) => {
                  const selected = frequency === freq.key;
                  return (
                    <Pressable
                      key={freq.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setFrequency(freq.key)}
                      style={[
                        styles.frequencyChip,
                        isCompactWidth && styles.frequencyChipCompact,
                        selected && styles.chipSelected,
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          selected && styles.chipTextSelected,
                        ]}
                      >
                        {freq.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* 6. Waktu Pemberitahuan Sebelum Jadwal */}
            <View style={styles.sectionBlock}>
              <View style={styles.offsetHeaderRow}>
                <Text style={styles.fieldLabel}>Waktu Pemberitahuan</Text>
                <Text style={styles.fieldHint}>Bisa pilih lebih dari satu</Text>
              </View>
              <View style={styles.wrapChips}>
                {REMINDER_OFFSET_OPTIONS.map((opt) => {
                  const isDisabledForDaily =
                    frequency === 'daily' && opt.isDayBased;
                  const selected =
                    !isDisabledForDaily && selectedOffsets.includes(opt.key);
                  return (
                    <Pressable
                      key={opt.key}
                      accessibilityRole="button"
                      disabled={isDisabledForDaily || isSubmitting}
                      onPress={() => toggleOffset(opt.key)}
                      style={[
                        styles.chip,
                        selected && styles.chipSelected,
                        isDisabledForDaily && styles.itemDisabled,
                      ]}
                    >
                      <Ionicons
                        name={
                          selected
                            ? 'checkmark-circle'
                            : 'notifications-outline'
                        }
                        size={14}
                        color={
                          isDisabledForDaily
                            ? '#94A3B8'
                            : selected
                              ? '#FFFFFF'
                              : '#3878B8'
                        }
                      />
                      <Text
                        style={[
                          styles.chipText,
                          selected && styles.chipTextSelected,
                          isDisabledForDaily && styles.chipTextDisabled,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {frequency !== 'daily' && hasDayBeforeSelected ? (
                <View style={styles.subPanel}>
                  <Text style={styles.subPanelTitle}>
                    Jam Pemberitahuan H-1 / H-2 / H-7
                  </Text>
                  <ExactTimePicker
                    hour={dayBeforeHour}
                    minute={dayBeforeMinute}
                    compact
                    disabled={isSubmitting}
                    accessibilityLabelPrefix="Jam H minus"
                    onChange={(nextH, nextM) => {
                      setDayBeforeHour(nextH);
                      setDayBeforeMinute(nextM);
                    }}
                  />
                </View>
              ) : null}

              {hasCustomSelected ? (
                <View style={styles.subPanel}>
                  <Text style={styles.subPanelTitle}>
                    Waktu Khusus (Menit Sebelum Jadwal)
                  </Text>
                  <View style={styles.customOffsetRow}>
                    <TextInput
                      style={[styles.textInput, styles.customOffsetInput]}
                      value={customOffsetInput}
                      onChangeText={(val) =>
                        setCustomOffsetInput(val.replace(/\D/g, '').slice(0, 5))
                      }
                      keyboardType="number-pad"
                      inputMode="numeric"
                      placeholder="45"
                      placeholderTextColor="#8A9BB0"
                      editable={!isSubmitting}
                    />
                    <Text style={styles.customOffsetUnit}>
                      menit sebelum jadwal
                    </Text>
                  </View>
                </View>
              ) : null}
            </View>

            {/* 7. Catatan Opsional */}
            <View style={styles.sectionBlock}>
              <Text style={styles.fieldLabel}>Catatan (Opsional)</Text>
              <TextInput
                style={[styles.textInput, styles.notesInput]}
                placeholder="Contoh: Bawa hasil laboratorium terbaru"
                placeholderTextColor="#8A9BB0"
                value={notes}
                onChangeText={setNotes}
                multiline
                maxLength={240}
                editable={!isSubmitting}
              />
            </View>
          </ScrollView>

          {/* Footer Tetap (Aman terhadap Safe Area & Android Navigation Bar) */}
          <View
            style={[
              styles.sheetFooter,
              {
                paddingHorizontal: horizontalPad,
                paddingBottom: isKeyboardVisible
                  ? 10
                  : Math.max(insets.bottom + 14, 18),
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Simpan pengingat kesehatan"
              disabled={isSubmitting}
              onPress={() => {
                void handleSave();
              }}
              style={({ pressed }) => [
                styles.submitButton,
                isSubmitting && { opacity: 0.7 },
                { opacity: pressed ? 0.85 : 1 },
              ]}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.submitButtonText}>
                  {mode === 'edit' ? 'Simpan Perubahan' : 'Simpan Pengingat'}
                </Text>
              )}
            </Pressable>
          </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 32, 57, 0.42)',
    justifyContent: 'flex-end',
  },
  backdropCentered: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  backdropDismiss: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheetWrapper: {
    width: '100%',
  },
  sheetWrapperWide: {
    maxWidth: 560,
  },
  sheetContainer: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  sheetContainerWide: {
    maxWidth: 560,
    borderRadius: 24,
    ...Platform.select({
      ios: {
        shadowColor: '#0B2039',
        shadowOffset: { width: 0, height: 12 },
        shadowOpacity: 0.16,
        shadowRadius: 28,
      },
      android: {
        elevation: 10,
      },
      web: {
        boxShadow: '0 16px 40px rgba(11, 32, 57, 0.18)',
      },
    }),
  },
  sheetHeaderWrap: {
    paddingTop: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF4FA',
    backgroundColor: '#FFFFFF',
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#DCEAF8',
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sheetTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: '#0B2039',
    letterSpacing: -0.2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F6FC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flex: 1,
    minHeight: 0,
  },
  formScroll: {
    paddingTop: 14,
    paddingBottom: 24,
    gap: 18,
  },
  sectionBlock: {
    gap: 8,
  },
  subFieldSpacing: {
    marginTop: 8,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    color: '#DC2626',
    fontWeight: '600',
    lineHeight: 17,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0B2039',
  },
  offsetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  fieldHint: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#53687E',
  },
  helperNote: {
    fontSize: 12,
    color: '#53687E',
    lineHeight: 17,
    marginTop: 2,
  },
  // ===== Penerima Pengingat (Responsif tanpa ellipsis) =====
  audienceListCard: {
    backgroundColor: '#F8FBFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    overflow: 'hidden',
  },
  audienceRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 50,
  },
  audienceRowItemSelected: {
    backgroundColor: '#EDF4FC',
  },
  audienceGridWide: {
    flexDirection: 'row',
    gap: 10,
  },
  audienceCardWide: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#F8FBFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    padding: 12,
  },
  audienceCardWideSelected: {
    backgroundColor: '#EDF4FC',
    borderColor: '#3878B8',
  },
  audienceIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#E5F0FC',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  audienceIconBoxSelected: {
    backgroundColor: '#0B2039',
  },
  audienceWideTopRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  audienceTextCol: {
    flex: 1,
    minWidth: 0,
  },
  audienceTextColWide: {
    width: '100%',
  },
  audienceTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0B2039',
    lineHeight: 18,
  },
  audienceTitleSelected: {
    color: '#0B2039',
  },
  audienceDesc: {
    fontSize: 11.5,
    color: '#53687E',
    lineHeight: 16,
    marginTop: 1,
  },
  rowHairline: {
    borderBottomWidth: 1,
    borderBottomColor: '#E8F0F8',
  },
  itemDisabled: {
    opacity: 0.48,
  },
  // ===== Sub-panel Compact (Penerima, Subjek, Jam H-1, Waktu Khusus) =====
  subPanel: {
    marginTop: 4,
    backgroundColor: '#F8FBFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    padding: 12,
    gap: 8,
  },
  subPanelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  subPanelTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0B2039',
  },
  countBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#3878B8',
    backgroundColor: '#E5F0FC',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  emptyPanelText: {
    fontSize: 12,
    color: '#53687E',
    lineHeight: 17,
  },
  compactListBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    overflow: 'hidden',
  },
  recipientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    minHeight: 46,
  },
  subjectOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    minHeight: 44,
  },
  recipientRowSelected: {
    backgroundColor: '#F0F7FF',
  },
  recipientAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#DCEAF8',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  recipientAvatarSelected: {
    backgroundColor: '#0B2039',
  },
  recipientAvatarText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0B2039',
  },
  recipientAvatarTextSelected: {
    color: '#FFFFFF',
  },
  recipientInfo: {
    flex: 1,
    minWidth: 0,
  },
  recipientNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  recipientName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0B2039',
    lineHeight: 18,
  },
  selfBadge: {
    backgroundColor: '#E5F0FC',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  selfBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#3878B8',
  },
  recipientRel: {
    fontSize: 11.5,
    color: '#53687E',
    marginTop: 1,
  },
  // ===== Dropdown Subjek Pengingat =====
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#DCEAF8',
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
  },
  dropdownTriggerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  dropdownTriggerText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0B2039',
    lineHeight: 18,
  },
  // ===== Inputs & Chips =====
  textInput: {
    backgroundColor: '#F5F7FA',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0B2039',
  },
  notesInput: {
    minHeight: 76,
    textAlignVertical: 'top',
  },
  wrapChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F5F7FA',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipSelected: {
    backgroundColor: '#0B2039',
    borderColor: '#0B2039',
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0B2039',
  },
  chipTextSelected: {
    color: '#FFFFFF',
  },
  chipTextDisabled: {
    color: '#94A3B8',
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dateInput: {
    flex: 1,
    textAlign: 'center',
    fontWeight: '600',
  },
  stepSquare: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#EDF4FC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickPresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  smallPill: {
    backgroundColor: '#F5F7FA',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderWidth: 1,
    borderColor: '#E4EEF8',
  },
  smallPillSelected: {
    backgroundColor: '#EDF4FC',
    borderColor: '#3878B8',
  },
  smallPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#53687E',
  },
  smallPillTextSelected: {
    color: '#0B2039',
    fontWeight: '700',
  },
  frequencyRow: {
    flexDirection: 'row',
    gap: 8,
  },
  frequencyRowWrap: {
    flexWrap: 'wrap',
  },
  frequencyChip: {
    flex: 1,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5F7FA',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  frequencyChipCompact: {
    flexGrow: 1,
    flexBasis: '45%',
  },
  customOffsetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  customOffsetInput: {
    width: 84,
    textAlign: 'center',
    fontWeight: '700',
  },
  customOffsetUnit: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: '#53687E',
  },
  // ===== Footer Tetap =====
  sheetFooter: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#EEF4FA',
    backgroundColor: '#FFFFFF',
  },
  submitButton: {
    backgroundColor: '#0B2039',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  submitButtonText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
