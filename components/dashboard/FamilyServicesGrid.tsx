import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { triggerLightImpact } from '../../utils/haptics';

export interface FamilyServiceShortcut {
  id: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: string;
  gradientColors: readonly [string, string, string];
  shadowColor: string;
  isEmergency?: boolean;
}

export const FAMILY_SERVICE_SHORTCUTS: readonly FamilyServiceShortcut[] = [
  {
    id: 'family',
    label: 'Keluarga',
    icon: 'people',
    route: '/family',
    gradientColors: ['#5A97FF', '#3478F6', '#2563EB'],
    shadowColor: '#3478F6',
  },
  {
    id: 'medical-records',
    label: 'Rekam Medis',
    icon: 'document-text',
    route: '/medical-records',
    gradientColors: ['#2DD4BF', '#14B8A6', '#0D9488'],
    shadowColor: '#14B8A6',
  },
  {
    id: 'hospitals',
    label: 'Rumah Sakit',
    icon: 'medkit',
    route: '/hospital-finder',
    gradientColors: ['#57D979', '#34C759', '#23A947'],
    shadowColor: '#34C759',
  },
  {
    id: 'emergency-sos',
    label: 'Emergency SOS',
    icon: 'alert-circle',
    route: '/emergency-sos',
    gradientColors: ['#FF6259', '#FF3B30', '#DC2626'],
    shadowColor: '#FF3B30',
    isEmergency: true,
  },
  {
    id: 'reminders',
    label: 'Pengingat',
    icon: 'notifications',
    route: '/health-reminder',
    gradientColors: ['#FFB340', '#FF9500', '#E57F00'],
    shadowColor: '#FF9500',
  },
  {
    id: 'education',
    label: 'Edukasi',
    icon: 'book',
    route: '/education',
    gradientColors: ['#C572EE', '#AF52DE', '#9333EA'],
    shadowColor: '#AF52DE',
  },
];

export interface FamilyServicesGridProps {
  onPressService: (route: string) => void;
}

export const FamilyServicesGrid: React.FC<FamilyServicesGridProps> = ({
  onPressService,
}) => {
  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>Layanan Keluarga</Text>
      </View>

      <View style={styles.cardSurface}>
        <View style={styles.grid}>
          {FAMILY_SERVICE_SHORTCUTS.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Buka layanan ${item.label}`}
              onPress={() => {
                void triggerLightImpact();
                onPressService(item.route);
              }}
              style={({ pressed }) => [
                styles.shortcutItem,
                pressed && styles.shortcutItemPressed,
              ]}
            >
              <View
                style={[
                  styles.iconShadowWrap,
                  Platform.OS === 'ios'
                    ? { shadowColor: item.shadowColor }
                    : undefined,
                ]}
              >
                <LinearGradient
                  colors={item.gradientColors}
                  locations={[0, 0.55, 1]}
                  start={{ x: 0.15, y: 0 }}
                  end={{ x: 0.85, y: 1 }}
                  style={styles.iconSquircle}
                >
                  <View pointerEvents="none" style={styles.topHighlight} />
                  <Ionicons name={item.icon} size={25} color="#FFFFFF" />
                </LinearGradient>
              </View>

              <Text
                style={[
                  styles.shortcutLabel,
                  item.isEmergency && styles.shortcutLabelEmergency,
                ]}
                numberOfLines={1}
              >
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: 16,
    marginBottom: 18,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    color: '#0B2039',
    letterSpacing: -0.2,
  },
  cardSurface: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingVertical: 16,
    paddingHorizontal: 10,
    ...Platform.select({
      ios: {
        shadowColor: '#0B2039',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.045,
        shadowRadius: 12,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 18,
  },
  shortcutItem: {
    width: '33.3333%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    gap: 8,
  },
  shortcutItemPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.95 }],
  },
  iconShadowWrap: {
    width: 56,
    height: 56,
    borderRadius: 17,
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.22,
        shadowRadius: 8,
      },
      android: {
        elevation: 3,
      },
    }),
  },
  iconSquircle: {
    width: 56,
    height: 56,
    borderRadius: 17,
    borderWidth: 0.75,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  topHighlight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '46%',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  shortcutLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0B2039',
    textAlign: 'center',
  },
  shortcutLabelEmergency: {
    color: '#C81E1E',
  },
});
