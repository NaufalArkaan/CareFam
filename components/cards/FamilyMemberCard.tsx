import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { familyColors, styles } from '../../styles/family.styles';
import type { FamilyMember } from '../../types';

export interface FamilyMemberCardProps {
  member: FamilyMember;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onViewDetail: (id: string) => void;
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
  onOpenActions?: (member: FamilyMember) => void;
}

function getMemberInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const FamilyMemberCard: React.FC<FamilyMemberCardProps> = ({
  member,
  isSelected,
  onSelect,
  onViewDetail,
  onOpenActions,
}) => {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Lihat detail profil ${member.name}`}
      onPress={() => onViewDetail(member.id)}
      style={({ pressed }) => [
        styles.memberRowCard,
        isSelected && styles.memberRowCardMonitored,
        pressed && { opacity: 0.9 },
      ]}
    >
      <View style={styles.memberRowLeft}>
        <View
          style={[
            styles.memberAvatar,
            isSelected && styles.memberAvatarMonitored,
          ]}
        >
          <Text
            style={[
              styles.memberAvatarText,
              isSelected && styles.memberAvatarTextMonitored,
            ]}
          >
            {getMemberInitials(member.name)}
          </Text>
        </View>

        <View style={styles.memberInfoCol}>
          <View style={styles.memberNameRow}>
            <Text style={styles.memberNameText} numberOfLines={1}>
              {member.name}
            </Text>
            {isSelected ? (
              <View style={styles.monitoredStatusBadge}>
                <Text style={styles.monitoredStatusBadgeText}>Dipantau</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.memberRelationText} numberOfLines={1}>
            {member.relationship}
          </Text>
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Menu tindakan untuk ${member.name}`}
        hitSlop={6}
        onPress={(e) => {
          e.stopPropagation();
          if (onOpenActions) {
            onOpenActions(member);
          } else {
            onSelect(member.id);
          }
        }}
        style={styles.moreActionBtn}
      >
        <Ionicons
          name="ellipsis-horizontal"
          size={18}
          color={familyColors.primary}
        />
      </Pressable>
    </Pressable>
  );
};
