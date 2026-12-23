import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

export interface ExactTimePickerProps {
  hour: number;
  minute: number;
  onChange: (nextHour: number, nextMinute: number) => void;
  disabled?: boolean;
  compact?: boolean;
  accessibilityLabelPrefix?: string;
}

function clampHour(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(23, Math.floor(value)));
}

function clampMinute(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(59, Math.floor(value)));
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

/**
 * Input waktu 24 jam (HH:mm) presisi 1 menit (00–59) dengan:
 * - Stepper ±1 jam dan ±1 menit
 * - Input manual keyboard numerik yang tersinkronisasi dua arah dengan stepper
 * - Tanpa pembulatan waktu otomatis
 */
export const ExactTimePicker: React.FC<ExactTimePickerProps> = ({
  hour,
  minute,
  onChange,
  disabled = false,
  compact = false,
  accessibilityLabelPrefix = 'Waktu',
}) => {
  const safeHour = clampHour(hour);
  const safeMinute = clampMinute(minute);

  const [hourDraft, setHourDraft] = useState<string>(pad2(safeHour));
  const [minuteDraft, setMinuteDraft] = useState<string>(pad2(safeMinute));
  const [isHourFocused, setIsHourFocused] = useState<boolean>(false);
  const [isMinuteFocused, setIsMinuteFocused] = useState<boolean>(false);

  useEffect(() => {
    if (!isHourFocused) {
      setHourDraft(pad2(safeHour));
    }
  }, [safeHour, isHourFocused]);

  useEffect(() => {
    if (!isMinuteFocused) {
      setMinuteDraft(pad2(safeMinute));
    }
  }, [safeMinute, isMinuteFocused]);

  const adjustHour = (delta: number) => {
    if (disabled) return;
    const nextHour = (safeHour + delta + 24) % 24;
    setHourDraft(pad2(nextHour));
    onChange(nextHour, safeMinute);
  };

  const adjustMinute = (delta: number) => {
    if (disabled) return;
    const nextMinute = (safeMinute + delta + 60) % 60;
    setMinuteDraft(pad2(nextMinute));
    onChange(safeHour, nextMinute);
  };

  const handleHourTextChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    setHourDraft(digits);
    if (digits.length === 0) return;
    const parsed = Number.parseInt(digits, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 23) {
      onChange(parsed, safeMinute);
    }
  };

  const handleHourBlur = () => {
    setIsHourFocused(false);
    if (hourDraft.trim() === '') {
      setHourDraft(pad2(safeHour));
      return;
    }
    const parsed = Number.parseInt(hourDraft, 10);
    const nextHour = Number.isFinite(parsed) ? clampHour(parsed) : safeHour;
    setHourDraft(pad2(nextHour));
    onChange(nextHour, safeMinute);
  };

  const handleMinuteTextChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    setMinuteDraft(digits);
    if (digits.length === 0) return;
    const parsed = Number.parseInt(digits, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 59) {
      onChange(safeHour, parsed);
    }
  };

  const handleMinuteBlur = () => {
    setIsMinuteFocused(false);
    if (minuteDraft.trim() === '') {
      setMinuteDraft(pad2(safeMinute));
      return;
    }
    const parsed = Number.parseInt(minuteDraft, 10);
    const nextMinute = Number.isFinite(parsed)
      ? clampMinute(parsed)
      : safeMinute;
    setMinuteDraft(pad2(nextMinute));
    onChange(safeHour, nextMinute);
  };

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      {/* Jam (00-23) */}
      <View style={styles.unitCol}>
        <Text style={styles.unitLabel}>Jam (00–23)</Text>
        <View style={styles.controlsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${accessibilityLabelPrefix} kurangi satu jam`}
            disabled={disabled}
            onPress={() => adjustHour(-1)}
            style={({ pressed }) => [
              styles.stepBtn,
              compact && styles.stepBtnCompact,
              disabled && styles.disabledOpacity,
              pressed && { opacity: 0.72 },
            ]}
          >
            <Ionicons name="remove" size={compact ? 14 : 16} color="#0B2039" />
          </Pressable>

          <TextInput
            accessibilityLabel={`${accessibilityLabelPrefix} input jam 24 jam`}
            style={[
              styles.numericInput,
              compact && styles.numericInputCompact,
              isHourFocused && styles.numericInputFocused,
            ]}
            value={hourDraft}
            onChangeText={handleHourTextChange}
            onFocus={() => setIsHourFocused(true)}
            onBlur={handleHourBlur}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={2}
            selectTextOnFocus
            editable={!disabled}
            placeholder="00"
            placeholderTextColor="#94A3B8"
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${accessibilityLabelPrefix} tambah satu jam`}
            disabled={disabled}
            onPress={() => adjustHour(1)}
            style={({ pressed }) => [
              styles.stepBtn,
              compact && styles.stepBtnCompact,
              disabled && styles.disabledOpacity,
              pressed && { opacity: 0.72 },
            ]}
          >
            <Ionicons name="add" size={compact ? 14 : 16} color="#0B2039" />
          </Pressable>
        </View>
      </View>

      <Text style={[styles.colon, compact && styles.colonCompact]}>:</Text>

      {/* Menit (00-59, interval 1 menit) */}
      <View style={styles.unitCol}>
        <Text style={styles.unitLabel}>Menit (00–59)</Text>
        <View style={styles.controlsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${accessibilityLabelPrefix} kurangi satu menit`}
            disabled={disabled}
            onPress={() => adjustMinute(-1)}
            style={({ pressed }) => [
              styles.stepBtn,
              compact && styles.stepBtnCompact,
              disabled && styles.disabledOpacity,
              pressed && { opacity: 0.72 },
            ]}
          >
            <Ionicons name="remove" size={compact ? 14 : 16} color="#0B2039" />
          </Pressable>

          <TextInput
            accessibilityLabel={`${accessibilityLabelPrefix} input menit 00 sampai 59`}
            style={[
              styles.numericInput,
              compact && styles.numericInputCompact,
              isMinuteFocused && styles.numericInputFocused,
            ]}
            value={minuteDraft}
            onChangeText={handleMinuteTextChange}
            onFocus={() => setIsMinuteFocused(true)}
            onBlur={handleMinuteBlur}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={2}
            selectTextOnFocus
            editable={!disabled}
            placeholder="00"
            placeholderTextColor="#94A3B8"
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${accessibilityLabelPrefix} tambah satu menit`}
            disabled={disabled}
            onPress={() => adjustMinute(1)}
            style={({ pressed }) => [
              styles.stepBtn,
              compact && styles.stepBtnCompact,
              disabled && styles.disabledOpacity,
              pressed && { opacity: 0.72 },
            ]}
          >
            <Ionicons name="add" size={compact ? 14 : 16} color="#0B2039" />
          </Pressable>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#F5F7FA',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingVertical: 12,
    paddingHorizontal: 10,
  },
  containerCompact: {
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 14,
  },
  unitCol: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  unitLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#53687E',
    letterSpacing: 0.2,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  stepBtn: {
    width: 34,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#E8F1FC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnCompact: {
    width: 30,
    height: 32,
    borderRadius: 10,
  },
  numericInput: {
    width: 48,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#D6E4F2',
    textAlign: 'center',
    fontSize: 19,
    fontWeight: '800',
    color: '#0B2039',
    paddingVertical: 0,
    paddingHorizontal: 4,
  },
  numericInputCompact: {
    width: 42,
    height: 34,
    fontSize: 16.5,
    borderRadius: 10,
  },
  numericInputFocused: {
    borderColor: '#3878B8',
    backgroundColor: '#F8FBFF',
  },
  colon: {
    fontSize: 20,
    fontWeight: '800',
    color: '#53687E',
    marginTop: 18,
  },
  colonCompact: {
    fontSize: 17,
    marginTop: 16,
  },
  disabledOpacity: {
    opacity: 0.45,
  },
});
