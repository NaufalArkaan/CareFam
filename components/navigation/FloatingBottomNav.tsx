import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { triggerSelectionHaptic } from '../../utils/haptics';

interface NavTabItem {
  key: 'dashboard' | 'family' | 'health-reminder' | 'profile';
  label: string;
  route: '/dashboard' | '/family' | '/health-reminder' | '/profile';
  activeIcon: keyof typeof Ionicons.glyphMap;
  inactiveIcon: keyof typeof Ionicons.glyphMap;
}

const USER_NAV_TABS: readonly NavTabItem[] = [
  {
    key: 'dashboard',
    label: 'Beranda',
    route: '/dashboard',
    activeIcon: 'home',
    inactiveIcon: 'home-outline',
  },
  {
    key: 'family',
    label: 'Keluarga',
    route: '/family',
    activeIcon: 'people',
    inactiveIcon: 'people-outline',
  },
  {
    key: 'health-reminder',
    label: 'Pengingat',
    route: '/health-reminder',
    activeIcon: 'notifications',
    inactiveIcon: 'notifications-outline',
  },
  {
    key: 'profile',
    label: 'Profil',
    route: '/profile',
    activeIcon: 'person',
    inactiveIcon: 'person-outline',
  },
];

const VISIBLE_TAB_PATHS = new Set<string>([
  '/dashboard',
  '/family',
  '/health-reminder',
  '/profile',
]);

export const FLOATING_NAV_BAR_HEIGHT = 68;

export function getFloatingNavBottomPadding(safeAreaBottom: number): number {
  return Math.max(safeAreaBottom + FLOATING_NAV_BAR_HEIGHT + 36, 116);
}

export function shouldShowUserBottomNav(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return VISIBLE_TAB_PATHS.has(normalized);
}

export const FloatingBottomNav: React.FC = () => {
  const pathname = usePathname();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const isVisible = VISIBLE_TAB_PATHS.has(normalizedPath);
  const activeIndex = Math.max(
    0,
    USER_NAV_TABS.findIndex((tab) => tab.route === normalizedPath)
  );

  const [tabsRowWidth, setTabsRowWidth] = useState<number>(0);
  const indicatorTranslateX = useRef(new Animated.Value(0)).current;
  const hasInitializedAnimRef = useRef<boolean>(false);

  const tabSlotWidth =
    tabsRowWidth > 0 ? tabsRowWidth / USER_NAV_TABS.length : 0;

  useEffect(() => {
    if (tabSlotWidth <= 0) return;

    const targetX = activeIndex * tabSlotWidth;

    if (!hasInitializedAnimRef.current) {
      indicatorTranslateX.setValue(targetX);
      hasInitializedAnimRef.current = true;
      return;
    }

    Animated.spring(indicatorTranslateX, {
      toValue: targetX,
      damping: 22,
      stiffness: 230,
      mass: 0.78,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [activeIndex, tabSlotWidth, indicatorTranslateX]);

  if (!isVisible) {
    return null;
  }

  const isCompact = width < 360;
  const bottomOffset = Math.max(insets.bottom + 10, 14);
  const capsuleHorizontalInset = isCompact ? 3 : 4;
  const capsuleWidth = Math.max(0, tabSlotWidth - capsuleHorizontalInset * 2);

  const handleTabsLayout = (event: LayoutChangeEvent) => {
    const measuredWidth = event.nativeEvent.layout.width;
    if (measuredWidth > 0 && Math.abs(measuredWidth - tabsRowWidth) > 0.5) {
      setTabsRowWidth(measuredWidth);
    }
  };

  const handleSelectTab = (tab: NavTabItem) => {
    if (normalizedPath === tab.route) {
      return;
    }
    void triggerSelectionHaptic();
    router.replace(tab.route);
  };

  return (
    <View
      pointerEvents="box-none"
      style={[styles.overlayWrapper, { bottom: bottomOffset }]}
    >
      <View
        accessibilityRole="tablist"
        style={[styles.floatingBar, isCompact && styles.floatingBarCompact]}
      >
        <View style={styles.tabsRow} onLayout={handleTabsLayout}>
          {/* Indikator Kapsul Navy dengan Transisi Halus */}
          {capsuleWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.activeCapsule,
                {
                  width: capsuleWidth,
                  left: capsuleHorizontalInset,
                  transform: [{ translateX: indicatorTranslateX }],
                },
              ]}
            />
          ) : null}

          {USER_NAV_TABS.map((tab) => {
            const isActive = normalizedPath === tab.route;

            return (
              <Pressable
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={tab.label}
                onPress={() => handleSelectTab(tab)}
                style={({ pressed }) => [
                  styles.tabButton,
                  { opacity: pressed ? 0.82 : 1 },
                ]}
              >
                <Ionicons
                  name={isActive ? tab.activeIcon : tab.inactiveIcon}
                  size={isCompact ? 19 : 20}
                  color={isActive ? '#FFFFFF' : '#53687E'}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabLabel,
                    isCompact && styles.tabLabelCompact,
                    isActive ? styles.tabLabelActive : styles.tabLabelInactive,
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlayWrapper: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 40,
  },
  floatingBar: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    borderRadius: 28,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(220, 234, 248, 0.96)',
    ...Platform.select({
      ios: {
        shadowColor: '#0B2039',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.12,
        shadowRadius: 22,
      },
      android: {
        elevation: 8,
      },
      web: {
        boxShadow: '0px 10px 26px rgba(11, 32, 57, 0.12)',
        backdropFilter: 'blur(18px)',
      },
    }),
  },
  floatingBarCompact: {
    paddingHorizontal: 4,
    paddingVertical: 5,
    borderRadius: 26,
  },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
    width: '100%',
  },
  activeCapsule: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 22,
    backgroundColor: '#0B2039',
    ...Platform.select({
      ios: {
        shadowColor: '#0B2039',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.22,
        shadowRadius: 8,
      },
      android: {
        elevation: 3,
      },
    }),
  },
  tabButton: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 8,
    minHeight: 54,
    zIndex: 1,
  },
  tabLabel: {
    fontSize: 10.5,
    letterSpacing: -0.1,
  },
  tabLabelCompact: {
    fontSize: 10,
  },
  tabLabelActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  tabLabelInactive: {
    color: '#53687E',
    fontWeight: '600',
  },
});
