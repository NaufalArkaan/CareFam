import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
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
  initialItem?: HealthReminderItem | null;
  initialDate?: string | null;
  familyMembers: readonly FamilyMember[];
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (input: CreateHealthReminderInput) => Promise<void>;
}

const QUICK_TIMES = ['07:00', '12:00', '18:00', '20:00'] as const;

function addDaysToLocalDate(baseDateStr: string, deltaDays: number): string {
  const base = parseLocalDate(baseDateStr) ?? new Date();
  const next = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + deltaDays
  );
  return getLocalDateString(next);
}

export const ReminderFormSheet: React.FC<ReminderFormSheetProps> = ({
  visible,
  mode,
  initialItem,
  initialDate,
  familyMembers,
  isSubmitting,
  onClose,
  onSubmit,
}) => {
  const insets = useSafeAreaInsets();

  const [title, setTitle] = useState('');
  const [familyMemberId, setFamilyMemberId] = useState<string | null>(null);
  const [familyMemberName, setFamilyMemberName] = useState<string>('Pribadi');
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

  useEffect(() => {
    if (!visible) return;
    setValidationError(null);

    if (mode === 'edit' && initialItem) {
      setTitle(initialItem.title);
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
      const defaultMember = familyMembers[0] ?? null;
      const prefillDate =
        initialDate && parseLocalDate(initialDate)
          ? initialDate
          : getLocalDateString();
      setTitle('');
      setFamilyMemberId(defaultMember ? defaultMember.id : null);
      setFamilyMemberName(defaultMember ? defaultMember.name : 'Pribadi');
      setCategory('medication');
      setDateStr(prefillDate);
      setHour(8);
      setMinute(0);
      setFrequency(initialDate ? 'once' : 'daily');
      setSelectedOffsets([...DEFAULT_NOTIFICATION_OFFSETS]);
      setDayBeforeHour(DEFAULT_DAY_BEFORE_HOUR);
      setDayBeforeMinute(DEFAULT_DAY_BEFORE_MINUTE);
      setCustomOffsetInput('45');
      setNotes('');
    }
  }, [visible, mode, initialItem, initialDate, familyMembers]);

  const toggleOffset = (key: ReminderNotificationOffsetKey) => {
    setSelectedOffsets((prev) => {
      if (prev.includes(key)) {
        // Pastikan minimal 1 waktu pemberitahuan tetap dipilih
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

    // Jika frekuensi harian, otomatis keluarkan offset H-1/H-2/H-7 yang hanya relevan untuk sekali/mingguan
    const effectiveOffsets =
      frequency === 'daily'
        ? selectedOffsets.filter((key) => !isDayBasedOffset(key))
        : selectedOffsets;

    const finalOffsets: ReminderNotificationOffsetKey[] =
      effectiveOffsets.length > 0
        ? effectiveOffsets
        : [...DEFAULT_NOTIFICATION_OFFSETS];

    setValidationError(null);
    const formattedTime = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;

    try {
      await onSubmit({
        title: cleanTitle,
        familyMemberId,
        familyMemberName,
        category,
        date: dateStr.trim(),
        time: formattedTime,
        frequency,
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
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdropDismiss} onPress={onClose} />

        <View
          style={[
            styles.sheetContainer,
            { paddingBottom: Math.max(insets.bottom + 16, 22) },
          ]}
        >
          <View style={styles.sheetHandle} />

          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              {mode === 'edit' ? 'Edit Pengingat' : 'Tambah Pengingat'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tutup form pengingat"
              hitSlop={8}
              onPress={onClose}
            >
              <Ionicons name="close" size={22} color="#0B2039" />
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.formScroll}
          >
            {validationError ? (
              <View style={styles.errorBox}>
                <Ionicons
                  name="alert-circle-outline"
                  size={16}
                  color="#DC2626"
                />
                <Text style={styles.errorText}>{validationError}</Text>
              </View>
            ) : null}

            {/* 1. Nama Pengingat */}
            <Text style={styles.fieldLabel}>Nama Pengingat</Text>
            <TextInput
              style={styles.textInput}
              placeholder="Contoh: Kontrol poli jantung RS"
              placeholderTextColor="#8A9BB0"
              value={title}
              onChangeText={setTitle}
              maxLength={100}
              editable={!isSubmitting}
            />

            {/* 2. Anggota Keluarga */}
            <Text style={styles.fieldLabel}>Anggota Keluarga</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.horizontalChips}
            >
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setFamilyMemberId(null);
                  setFamilyMemberName('Pribadi');
                }}
                style={[
                  styles.chip,
                  familyMemberId === null && styles.chipSelected,
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={14}
                  color={familyMemberId === null ? '#FFFFFF' : '#3878B8'}
                />
                <Text
                  style={[
                    styles.chipText,
                    familyMemberId === null && styles.chipTextSelected,
                  ]}
                >
                  Pribadi
                </Text>
              </Pressable>

              {familyMembers.map((member) => {
                const selected = familyMemberId === member.id;
                return (
                  <Pressable
                    key={member.id}
                    accessibilityRole="button"
                    onPress={() => {
                      setFamilyMemberId(member.id);
                      setFamilyMemberName(member.name);
                    }}
                    style={[styles.chip, selected && styles.chipSelected]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextSelected,
                      ]}
                      numberOfLines={1}
                    >
                      {member.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* 3. Kategori */}
            <Text style={styles.fieldLabel}>Kategori</Text>
            <View style={styles.wrapChips}>
              {REMINDER_CATEGORIES.map((cat) => {
                const selected = category === cat.key;
                return (
                  <Pressable
                    key={cat.key}
                    accessibilityRole="button"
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

            {/* 4. Tanggal */}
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

            {/* 5. Waktu (Format 24 jam HH:mm, interval 1 menit + input manual numerik) */}
            <Text style={styles.fieldLabel}>Waktu (24 Jam • Presisi 1 Menit)</Text>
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

            {/* 6. Pengulangan */}
            <Text style={styles.fieldLabel}>Pengulangan</Text>
            <View style={styles.frequencyRow}>
              {REMINDER_FREQUENCIES.map((freq) => {
                const selected = frequency === freq.key;
                return (
                  <Pressable
                    key={freq.key}
                    accessibilityRole="button"
                    onPress={() => setFrequency(freq.key)}
                    style={[
                      styles.frequencyChip,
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

            {/* 7. Waktu Pemberitahuan Sebelum Jadwal (Multi-select) */}
            <View style={styles.offsetHeaderRow}>
              <Text style={styles.fieldLabel}>Notifikasi Sebelum Jadwal</Text>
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
                      isDisabledForDaily && styles.chipDisabled,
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

            {/* Jam Pemberitahuan H-1 / H-2 / H-7 */}
            {frequency !== 'daily' && hasDayBeforeSelected ? (
              <View style={styles.subConfigBox}>
                <Text style={styles.subConfigTitle}>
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

            {/* Waktu Pemberitahuan Khusus */}
            {hasCustomSelected ? (
              <View style={styles.subConfigBox}>
                <Text style={styles.subConfigTitle}>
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

            {/* 8. Catatan Opsional */}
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
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 32, 57, 0.38)',
    justifyContent: 'flex-end',
  },
  backdropDismiss: {
    flex: 1,
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    maxHeight: '90%',
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#DCEAF8',
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 17.5,
    fontWeight: '700',
    color: '#0B2039',
  },
  formScroll: {
    paddingBottom: 14,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    color: '#DC2626',
    fontWeight: '600',
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0B2039',
    marginTop: 12,
    marginBottom: 6,
  },
  offsetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldHint: {
    fontSize: 11,
    fontWeight: '600',
    color: '#53687E',
  },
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
    minHeight: 72,
    textAlignVertical: 'top',
  },
  horizontalChips: {
    gap: 8,
    paddingVertical: 2,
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
  chipDisabled: {
    opacity: 0.45,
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
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#EDF4FC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickPresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  smallPill: {
    backgroundColor: '#F5F7FA',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  smallPillSelected: {
    backgroundColor: '#DCEAF8',
  },
  smallPillText: {
    fontSize: 11.5,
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
  frequencyChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5F7FA',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingVertical: 10,
  },
  subConfigBox: {
    marginTop: 10,
    backgroundColor: '#F8FBFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DCEAF8',
    padding: 12,
    gap: 8,
  },
  subConfigTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0B2039',
  },
  customOffsetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  customOffsetInput: {
    width: 96,
    textAlign: 'center',
    fontWeight: '700',
    backgroundColor: '#FFFFFF',
  },
  customOffsetUnit: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: '#53687E',
  },
  submitButton: {
    marginTop: 18,
    backgroundColor: '#0B2039',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitButtonText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
