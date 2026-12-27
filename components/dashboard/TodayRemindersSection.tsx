import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  getReminderCategoryMeta,
  HealthReminderItem,
  HealthReminderStatus,
} from '../../types/healthReminder';

export interface TodayReminderEntry {
  item: HealthReminderItem;
  status: HealthReminderStatus;
}

export interface TodayRemindersSectionProps {
  entries: readonly TodayReminderEntry[];
  isLoading: boolean;
  onPressSeeAll: () => void;
  onPressReminder: (reminderId: string) => void;
}

function getStatusMeta(status: HealthReminderStatus): {
  label: string;
  bg: string;
  color: string;
} {
  if (status === 'completed') {
    return { label: 'Selesai', bg: '#EAF6EE', color: '#15803D' };
  }
  if (status === 'missed') {
    return { label: 'Terlewat', bg: '#FEF2F2', color: '#DC2626' };
  }
  return { label: 'Mendatang', bg: '#EDF4FC', color: '#3878B8' };
}

export const TodayRemindersSection: React.FC<TodayRemindersSectionProps> = ({
  entries,
  isLoading,
  onPressSeeAll,
  onPressReminder,
}) => {
  return (
    <View style={styles.wrapper}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>Pengingat Hari Ini</Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Lihat semua pengingat kesehatan"
          hitSlop={8}
          onPress={onPressSeeAll}
          style={({ pressed }) => [
            styles.seeAllButton,
            { opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={styles.seeAllText}>Lihat Semua</Text>
          <Ionicons name="chevron-forward" size={14} color="#3878B8" />
        </Pressable>
      </View>

      {isLoading ? (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color="#3878B8" />
          <Text style={styles.stateText}>Memuat jadwal hari ini...</Text>
        </View>
      ) : entries.length === 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tambah pengingat kesehatan"
          onPress={onPressSeeAll}
          style={({ pressed }) => [
            styles.emptyCard,
            { opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <View style={styles.emptyIconCircle}>
            <Ionicons name="calendar-outline" size={20} color="#3878B8" />
          </View>
          <View style={styles.emptyTextCol}>
            <Text style={styles.emptyTitle}>Belum ada pengingat hari ini</Text>
            <Text style={styles.emptySubtitle}>
              Ketuk untuk menambah jadwal obat, vitamin, atau kontrol keluarga.
            </Text>
          </View>
          <Ionicons name="add-circle" size={22} color="#0B2039" />
        </Pressable>
      ) : (
        <View style={styles.listCard}>
          {entries.map(({ item, status }, index) => {
            const catMeta = getReminderCategoryMeta(item.category);
            const statusMeta = getStatusMeta(status);
            const isLast = index === entries.length - 1;

            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={`Lihat pengingat ${item.title}`}
                onPress={() => onPressReminder(item.id)}
                style={({ pressed }) => [
                  styles.itemRow,
                  !isLast && styles.itemRowBorder,
                  { opacity: pressed ? 0.78 : 1 },
                ]}
              >
                <View
                  style={[styles.iconBadge, { backgroundColor: catMeta.softBg }]}
                >
                  <Ionicons
                    name={catMeta.icon}
                    size={18}
                    color={catMeta.tint}
                  />
                </View>

                <View style={styles.itemInfo}>
                  <Text style={styles.itemTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <View style={styles.itemMetaRow}>
                    <Text style={styles.itemMember} numberOfLines={1}>
                      {item.scope === 'family'
                        ? item.isAssignedToMe
                          ? 'Keluarga • Untuk Saya'
                          : 'Keluarga'
                        : 'Pribadi'}
                    </Text>
                    <Text style={styles.metaDot}>•</Text>
                    <Ionicons name="time-outline" size={12} color="#53687E" />
                    <Text style={styles.itemTime}>{item.time}</Text>
                  </View>
                </View>

                <View
                  style={[styles.statusPill, { backgroundColor: statusMeta.bg }]}
                >
                  <Text
                    style={[styles.statusPillText, { color: statusMeta.color }]}
                  >
                    {statusMeta.label}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 16,
    marginBottom: 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 10,
  },
  sectionTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    color: '#0B2039',
    letterSpacing: -0.2,
  },
  seeAllButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
  },
  seeAllText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#3878B8',
  },
  listCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowColor: '#0B2039',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.04,
        shadowRadius: 10,
      },
      android: {
        elevation: 1,
      },
    }),
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  itemRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#EEF4FA',
  },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  itemInfo: {
    flex: 1,
    minWidth: 0,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0B2039',
    marginBottom: 3,
  },
  itemMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  itemMember: {
    fontSize: 12,
    fontWeight: '500',
    color: '#53687E',
    flexShrink: 1,
  },
  metaDot: {
    fontSize: 12,
    color: '#94A3B8',
  },
  itemTime: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0B2039',
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  stateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingVertical: 18,
    paddingHorizontal: 16,
  },
  stateText: {
    fontSize: 12.5,
    color: '#53687E',
    fontWeight: '500',
  },
  emptyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    padding: 14,
  },
  emptyIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: '#EDF4FC',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  emptyTextCol: {
    flex: 1,
    minWidth: 0,
  },
  emptyTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0B2039',
    marginBottom: 2,
  },
  emptySubtitle: {
    fontSize: 12,
    color: '#53687E',
    lineHeight: 17,
  },
});
