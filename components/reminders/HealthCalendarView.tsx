import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  computeReminderStatusForDate,
  doesReminderOccurOnDate,
  getLocalDateString,
  parseLocalDate,
} from '../../services/healthReminderService';
import {
  formatOffsetLabel,
  getReminderCategoryMeta,
  getReminderFrequencyLabel,
  HealthReminderItem,
  HealthReminderStatus,
} from '../../types/healthReminder';
import { triggerLightImpact, triggerSelectionHaptic } from '../../utils/haptics';

export interface HealthCalendarViewProps {
  reminders: readonly HealthReminderItem[];
  onSelectReminder: (item: HealthReminderItem) => void;
  onAddReminderForDate: (dateStr: string) => void;
}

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

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

const FULL_WEEKDAY_NAMES = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
] as const;

function buildDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${(monthIndex + 1).toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
}

function formatFullSelectedDate(dateStr: string): string {
  const parsed = parseLocalDate(dateStr);
  if (!parsed) return dateStr;
  const weekday = FULL_WEEKDAY_NAMES[parsed.getDay()] ?? '';
  const month = MONTH_NAMES[parsed.getMonth()] ?? '';
  return `${weekday}, ${parsed.getDate()} ${month} ${parsed.getFullYear()}`;
}

function getStatusPill(status: HealthReminderStatus): {
  label: string;
  bg: string;
  color: string;
  dotColor: string;
} {
  if (status === 'completed') {
    return {
      label: 'Selesai',
      bg: '#EAF6EE',
      color: '#15803D',
      dotColor: '#15803D',
    };
  }
  if (status === 'missed') {
    return {
      label: 'Terlewat',
      bg: '#FEF2F2',
      color: '#DC2626',
      dotColor: '#DC2626',
    };
  }
  return {
    label: 'Mendatang',
    bg: '#EDF4FC',
    color: '#3878B8',
    dotColor: '#3878B8',
  };
}

export const HealthCalendarView: React.FC<HealthCalendarViewProps> = ({
  reminders,
  onSelectReminder,
  onAddReminderForDate,
}) => {
  const todayDate = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => getLocalDateString(todayDate), [todayDate]);

  const [viewYear, setViewYear] = useState<number>(todayDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(todayDate.getMonth());
  const [selectedDateStr, setSelectedDateStr] = useState<string>(todayStr);
  const [showMonthYearPicker, setShowMonthYearPicker] =
    useState<boolean>(false);

  const calendarCells = useMemo(() => {
    const firstDayWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();

    const cells: Array<{
      key: string;
      dayNumber: number | null;
      dateStr: string | null;
      dotColors: string[];
    }> = [];

    for (let i = 0; i < firstDayWeekday; i += 1) {
      cells.push({
        key: `pad-start-${i}`,
        dayNumber: null,
        dateStr: null,
        dotColors: [],
      });
    }

    const now = new Date();
    for (let day = 1; day <= totalDays; day += 1) {
      const dateStr = buildDateKey(viewYear, viewMonth, day);
      const dayReminders = reminders.filter((item) =>
        doesReminderOccurOnDate(item, dateStr)
      );

      // Kumpulkan warna dot unik (maksimal 3) sesuai status jadwal pada tanggal tersebut
      const statusSet = new Set<HealthReminderStatus>();
      for (const rem of dayReminders) {
        statusSet.add(computeReminderStatusForDate(rem, dateStr, now));
      }

      const dotColors: string[] = [];
      if (statusSet.has('upcoming')) dotColors.push('#3878B8');
      if (statusSet.has('completed')) dotColors.push('#15803D');
      if (statusSet.has('missed')) dotColors.push('#DC2626');

      cells.push({
        key: dateStr,
        dayNumber: day,
        dateStr,
        dotColors,
      });
    }

    const remainder = cells.length % 7;
    if (remainder !== 0) {
      for (let i = 0; i < 7 - remainder; i += 1) {
        cells.push({
          key: `pad-end-${i}`,
          dayNumber: null,
          dateStr: null,
          dotColors: [],
        });
      }
    }

    return cells;
  }, [viewYear, viewMonth, reminders]);

  const selectedDayReminders = useMemo(() => {
    const now = new Date();
    return reminders
      .filter((item) => doesReminderOccurOnDate(item, selectedDateStr))
      .map((item) => ({
        item,
        status: computeReminderStatusForDate(item, selectedDateStr, now),
      }))
      .sort((a, b) => a.item.time.localeCompare(b.item.time));
  }, [reminders, selectedDateStr]);

  const handlePrevMonth = () => {
    void triggerSelectionHaptic();
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    void triggerSelectionHaptic();
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    void triggerSelectionHaptic();
    const now = new Date();
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedDateStr(getLocalDateString(now));
    setShowMonthYearPicker(false);
  };

  return (
    <View style={styles.wrapper}>
      {/* Kartu Kalender Bulanan */}
      <View style={styles.calendarCard}>
        <View style={styles.calendarTopBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Bulan sebelumnya"
            onPress={handlePrevMonth}
            style={styles.navIconBtn}
          >
            <Ionicons name="chevron-back" size={18} color="#0B2039" />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih bulan dan tahun"
            onPress={() => {
              void triggerSelectionHaptic();
              setShowMonthYearPicker((prev) => !prev);
            }}
            style={styles.monthYearBtn}
          >
            <Text style={styles.monthYearText}>
              {MONTH_NAMES[viewMonth]} {viewYear}
            </Text>
            <Ionicons
              name={showMonthYearPicker ? 'chevron-up' : 'chevron-down'}
              size={15}
              color="#3878B8"
            />
          </Pressable>

          <View style={styles.topRightControls}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali ke hari ini"
              onPress={handleJumpToday}
              style={styles.todayChip}
            >
              <Text style={styles.todayChipText}>Hari Ini</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Bulan berikutnya"
              onPress={handleNextMonth}
              style={styles.navIconBtn}
            >
              <Ionicons name="chevron-forward" size={18} color="#0B2039" />
            </Pressable>
          </View>
        </View>

        {/* Pemilih Bulan & Tahun Cepat */}
        {showMonthYearPicker ? (
          <View style={styles.monthYearPanel}>
            <View style={styles.yearControlRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tahun sebelumnya"
                onPress={() => setViewYear((y) => y - 1)}
                style={styles.yearStepBtn}
              >
                <Ionicons name="remove" size={15} color="#0B2039" />
              </Pressable>
              <Text style={styles.yearLabelText}>{viewYear}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tahun berikutnya"
                onPress={() => setViewYear((y) => y + 1)}
                style={styles.yearStepBtn}
              >
                <Ionicons name="add" size={15} color="#0B2039" />
              </Pressable>
            </View>

            <View style={styles.monthsGrid}>
              {SHORT_MONTH_NAMES.map((mLabel, idx) => {
                const active = idx === viewMonth;
                return (
                  <Pressable
                    key={mLabel}
                    accessibilityRole="button"
                    onPress={() => {
                      void triggerSelectionHaptic();
                      setViewMonth(idx);
                      setShowMonthYearPicker(false);
                    }}
                    style={[
                      styles.monthChip,
                      active && styles.monthChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.monthChipText,
                        active && styles.monthChipTextActive,
                      ]}
                    >
                      {mLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Header Hari dalam Pekan */}
        <View style={styles.weekdayRow}>
          {WEEKDAY_HEADERS.map((label, idx) => (
            <Text
              key={label}
              style={[
                styles.weekdayLabel,
                idx === 0 && styles.weekdayLabelSunday,
              ]}
            >
              {label}
            </Text>
          ))}
        </View>

        {/* Grid Tanggal */}
        <View style={styles.daysGrid}>
          {calendarCells.map((cell) => {
            if (!cell.dateStr || cell.dayNumber === null) {
              return <View key={cell.key} style={styles.dayCell} />;
            }

            const isSelected = cell.dateStr === selectedDateStr;
            const isToday = cell.dateStr === todayStr;

            return (
              <Pressable
                key={cell.key}
                accessibilityRole="button"
                accessibilityLabel={`Tanggal ${cell.dateStr}`}
                onPress={() => {
                  void triggerSelectionHaptic();
                  setSelectedDateStr(cell.dateStr as string);
                }}
                style={styles.dayCell}
              >
                <View
                  style={[
                    styles.dayCircle,
                    isToday && !isSelected && styles.dayCircleToday,
                    isSelected && styles.dayCircleSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      isToday && !isSelected && styles.dayTextToday,
                      isSelected && styles.dayTextSelected,
                    ]}
                  >
                    {cell.dayNumber}
                  </Text>
                </View>

                <View style={styles.dotsRow}>
                  {cell.dotColors.map((dotColor, idx) => (
                    <View
                      key={`${cell.key}-dot-${idx}`}
                      style={[
                        styles.indicatorDot,
                        {
                          backgroundColor: isSelected ? '#0B2039' : dotColor,
                        },
                      ]}
                    />
                  ))}
                </View>
              </Pressable>
            );
          })}
        </View>

        {/* Legenda Status Ringkas */}
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#3878B8' }]} />
            <Text style={styles.legendText}>Mendatang</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#15803D' }]} />
            <Text style={styles.legendText}>Selesai</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#DC2626' }]} />
            <Text style={styles.legendText}>Terlewat</Text>
          </View>
        </View>
      </View>

      {/* Daftar Jadwal untuk Tanggal Terpilih */}
      <View style={styles.selectedDateSection}>
        <View style={styles.selectedHeaderRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.selectedDateTitle} numberOfLines={1}>
              {formatFullSelectedDate(selectedDateStr)}
            </Text>
            <Text style={styles.selectedDateSub}>
              {selectedDayReminders.length === 0
                ? 'Tidak ada jadwal kesehatan pada tanggal ini'
                : `${selectedDayReminders.length} jadwal tercatat`}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Tambah pengingat pada ${selectedDateStr}`}
            onPress={() => {
              void triggerLightImpact();
              onAddReminderForDate(selectedDateStr);
            }}
            style={({ pressed }) => [
              styles.addOnDateBtn,
              pressed && { opacity: 0.85 },
            ]}
          >
            <Ionicons name="add" size={16} color="#FFFFFF" />
            <Text style={styles.addOnDateBtnText}>Tambah</Text>
          </Pressable>
        </View>

        {selectedDayReminders.length === 0 ? (
          <View style={styles.emptyDateCard}>
            <Ionicons name="calendar-clear-outline" size={24} color="#3878B8" />
            <Text style={styles.emptyDateText}>
              Belum ada pengingat kesehatan untuk tanggal ini.
            </Text>
          </View>
        ) : (
          <View style={styles.dayList}>
            {selectedDayReminders.map(({ item, status }) => {
              const catMeta = getReminderCategoryMeta(item.category);
              const pill = getStatusPill(status);
              const offsetSummary =
                item.notificationOffsets.length > 1
                  ? `${item.notificationOffsets.length} pemberitahuan`
                  : formatOffsetLabel(
                      item.notificationOffsets[0] ?? 'at_time',
                      {
                        dayBeforeHour: item.dayBeforeHour,
                        dayBeforeMinute: item.dayBeforeMinute,
                        customOffsetMinutes: item.customOffsetMinutes,
                      }
                    );

              return (
                <Pressable
                  key={`${selectedDateStr}-${item.id}`}
                  accessibilityRole="button"
                  onPress={() => onSelectReminder(item)}
                  style={[
                    styles.dayItemCard,
                    !item.isActive && styles.dayItemCardInactive,
                  ]}
                >
                  <View
                    style={[
                      styles.dayItemIcon,
                      { backgroundColor: catMeta.softBg },
                    ]}
                  >
                    <Ionicons
                      name={catMeta.icon}
                      size={18}
                      color={catMeta.tint}
                    />
                  </View>

                  <View style={styles.dayItemBody}>
                    <View style={styles.dayItemTopRow}>
                      <Text style={styles.dayItemTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <View
                        style={[
                          styles.statusPill,
                          { backgroundColor: pill.bg },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            { color: pill.color },
                          ]}
                        >
                          {pill.label}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.dayItemMetaRow}>
                      <Text style={styles.dayItemTime}>{item.time}</Text>
                      <Text style={styles.metaSep}>•</Text>
                      <Text style={styles.dayItemMeta} numberOfLines={1}>
                        {item.scope === 'family'
                          ? item.isAssignedToMe
                            ? 'Untuk Saya'
                            : 'Keluarga'
                          : 'Pribadi'}
                      </Text>
                      <Text style={styles.metaSep}>•</Text>
                      <Text style={styles.dayItemMeta}>
                        {getReminderFrequencyLabel(item.frequency, true)}
                      </Text>
                    </View>

                    <View style={styles.offsetTagRow}>
                      <Ionicons
                        name="notifications-outline"
                        size={11.5}
                        color="#3878B8"
                      />
                      <Text style={styles.offsetTagText}>{offsetSummary}</Text>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    gap: 14,
  },
  calendarCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    padding: 14,
    ...Platform.select({
      ios: {
        shadowColor: '#0B2039',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.05,
        shadowRadius: 12,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  calendarTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  navIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#F1F6FC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthYearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: '#F5F9FF',
  },
  monthYearText: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0B2039',
  },
  topRightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  todayChip: {
    backgroundColor: '#EDF4FC',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  todayChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#3878B8',
  },
  monthYearPanel: {
    backgroundColor: '#F7FAFE',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    padding: 10,
    marginBottom: 12,
    gap: 10,
  },
  yearControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  yearStepBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCEAF8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  yearLabelText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0B2039',
    minWidth: 54,
    textAlign: 'center',
  },
  monthsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  monthChip: {
    width: '23%',
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E4EEF8',
    alignItems: 'center',
  },
  monthChipActive: {
    backgroundColor: '#0B2039',
    borderColor: '#0B2039',
  },
  monthChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0B2039',
  },
  monthChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  weekdayRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  weekdayLabel: {
    width: '14.285%',
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: '#53687E',
  },
  weekdayLabelSunday: {
    color: '#DC2626',
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCell: {
    width: '14.285%',
    alignItems: 'center',
    paddingVertical: 4,
    gap: 3,
  },
  dayCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCircleToday: {
    backgroundColor: '#EDF4FC',
    borderWidth: 1.5,
    borderColor: '#3878B8',
  },
  dayCircleSelected: {
    backgroundColor: '#0B2039',
  },
  dayText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0B2039',
  },
  dayTextToday: {
    color: '#3878B8',
    fontWeight: '800',
  },
  dayTextSelected: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    height: 6,
  },
  indicatorDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#EEF4FA',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  legendText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#53687E',
  },
  selectedDateSection: {
    gap: 10,
  },
  selectedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  selectedDateTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0B2039',
  },
  selectedDateSub: {
    fontSize: 12,
    fontWeight: '500',
    color: '#53687E',
    marginTop: 2,
  },
  addOnDateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#0B2039',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  addOnDateBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  emptyDateCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingVertical: 20,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 6,
  },
  emptyDateText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#53687E',
    textAlign: 'center',
  },
  dayList: {
    gap: 9,
  },
  dayItemCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    padding: 13,
  },
  dayItemCardInactive: {
    opacity: 0.62,
  },
  dayItemIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  dayItemBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  dayItemTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dayItemTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#0B2039',
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  statusPillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  dayItemMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dayItemTime: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0B2039',
  },
  metaSep: {
    fontSize: 11,
    color: '#94A3B8',
  },
  dayItemMeta: {
    fontSize: 12,
    fontWeight: '500',
    color: '#53687E',
  },
  offsetTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  offsetTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#3878B8',
  },
});
