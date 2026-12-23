import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { EducationCategory, HealthEducationArticle } from '../../types/admin';

export interface HealthEducationCarouselProps {
  articles: readonly HealthEducationArticle[];
  isLoading: boolean;
  errorMessage: string | null;
  onPressArticle: (articleId: string) => void;
  onPressSeeAll: () => void;
  onRetry: () => void;
}

const AUTO_SLIDE_INTERVAL_MS = 5000;
const INTERACTION_RESUME_DELAY_MS = 4000;
const CARD_GAP = 12;

interface CategoryVisualTheme {
  gradient: readonly [string, string, string];
  icon: keyof typeof Ionicons.glyphMap;
}

function getCategoryVisualTheme(
  category: EducationCategory
): CategoryVisualTheme {
  switch (category) {
    case 'Nutrisi':
      return {
        gradient: ['#123A63', '#235E99', '#4F93D1'],
        icon: 'nutrition-outline',
      };
    case 'Kesehatan Anak':
      return {
        gradient: ['#0F335C', '#2B6CB0', '#63A4E0'],
        icon: 'happy-outline',
      };
    case 'Lansia':
      return {
        gradient: ['#153254', '#2E5C8A', '#5C8FC0'],
        icon: 'heart-outline',
      };
    case 'Penyakit Kronis':
      return {
        gradient: ['#0B2039', '#1E4A7A', '#3878B8'],
        icon: 'pulse-outline',
      };
    case 'Gaya Hidup':
      return {
        gradient: ['#0E3656', '#21679A', '#4B9AC9'],
        icon: 'fitness-outline',
      };
    default:
      return {
        gradient: ['#0B2039', '#215287', '#3878B8'],
        icon: 'medkit-outline',
      };
  }
}

export const HealthEducationCarousel: React.FC<HealthEducationCarouselProps> = ({
  articles,
  isLoading,
  errorMessage,
  onPressArticle,
  onPressSeeAll,
  onRetry,
}) => {
  const { width: screenWidth } = useWindowDimensions();
  const isCompactScreen = screenWidth < 360;

  // Lebar ~80% viewport agar sebagian card berikutnya terlihat sebagai petunjuk swipe
  const cardWidth = Math.min(Math.round(screenWidth * 0.8), 344);
  const cardHeight = isCompactScreen ? 168 : 182;
  const snapInterval = cardWidth + CARD_GAP;

  const flatListRef = useRef<FlatList<HealthEducationArticle> | null>(null);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeIndexRef = useRef<number>(0);

  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isPausedByUser, setIsPausedByUser] = useState<boolean>(false);
  const [failedImageIds, setFailedImageIds] = useState<Record<string, boolean>>(
    {}
  );

  // Reset index saat daftar artikel berubah
  useEffect(() => {
    if (activeIndex >= articles.length && articles.length > 0) {
      activeIndexRef.current = 0;
      setActiveIndex(0);
    }
  }, [articles.length, activeIndex]);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) {
        clearTimeout(resumeTimerRef.current);
      }
    };
  }, []);

  // Auto-slide setiap 5 detik, berhenti sementara saat pengguna berinteraksi
  useEffect(() => {
    if (isLoading || errorMessage || articles.length <= 1 || isPausedByUser) {
      return;
    }

    const timer = setInterval(() => {
      const nextIndex = (activeIndexRef.current + 1) % articles.length;
      activeIndexRef.current = nextIndex;
      setActiveIndex(nextIndex);

      flatListRef.current?.scrollToOffset({
        offset: nextIndex * snapInterval,
        animated: true,
      });
    }, AUTO_SLIDE_INTERVAL_MS);

    return () => {
      clearInterval(timer);
    };
  }, [isLoading, errorMessage, articles.length, isPausedByUser, snapInterval]);

  const scheduleAutoSlideResume = useCallback(() => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
    }
    resumeTimerRef.current = setTimeout(() => {
      setIsPausedByUser(false);
    }, INTERACTION_RESUME_DELAY_MS);
  }, []);

  const handleScrollBeginDrag = useCallback(() => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
    }
    setIsPausedByUser(true);
  }, []);

  const syncIndexFromOffset = useCallback(
    (offsetX: number) => {
      if (articles.length === 0 || snapInterval <= 0) return;
      const computedIndex = Math.round(offsetX / snapInterval);
      const clampedIndex = Math.max(
        0,
        Math.min(articles.length - 1, computedIndex)
      );
      if (clampedIndex !== activeIndexRef.current) {
        activeIndexRef.current = clampedIndex;
        setActiveIndex(clampedIndex);
      }
    },
    [articles.length, snapInterval]
  );

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncIndexFromOffset(event.nativeEvent.contentOffset.x);
      scheduleAutoSlideResume();
    },
    [syncIndexFromOffset, scheduleAutoSlideResume]
  );

  const handleScrollEndDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncIndexFromOffset(event.nativeEvent.contentOffset.x);
      scheduleAutoSlideResume();
    },
    [syncIndexFromOffset, scheduleAutoSlideResume]
  );

  const handleImageError = useCallback((articleId: string) => {
    setFailedImageIds((prev) => ({ ...prev, [articleId]: true }));
  }, []);

  const renderCard = useCallback(
    ({ item }: { item: HealthEducationArticle }) => {
      const theme = getCategoryVisualTheme(item.category);
      const hasValidImage =
        Boolean(item.image_url && item.image_url.trim().length > 0) &&
        !failedImageIds[item.id];

      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Baca artikel ${item.title}`}
          onPress={() => onPressArticle(item.id)}
          style={({ pressed }) => [
            styles.cardContainer,
            {
              width: cardWidth,
              height: cardHeight,
              transform: [{ scale: pressed ? 0.985 : 1 }],
            },
          ]}
        >
          {/* Latar Belakang Thumbnail atau Fallback Visual Medis */}
          {hasValidImage && item.image_url ? (
            <Image
              source={{ uri: item.image_url }}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
              onError={() => handleImageError(item.id)}
            />
          ) : (
            <LinearGradient
              colors={theme.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            >
              <View pointerEvents="none" style={styles.fallbackOrbLarge} />
              <View pointerEvents="none" style={styles.fallbackOrbSmall} />
              <View pointerEvents="none" style={styles.fallbackWatermark}>
                <Ionicons
                  name={theme.icon}
                  size={68}
                  color="rgba(255, 255, 255, 0.16)"
                />
              </View>
            </LinearGradient>
          )}

          {/* Gradient Overlay Gelap Halus agar Kategori & Judul Selalu Terbaca */}
          <LinearGradient
            colors={[
              'rgba(11, 32, 57, 0.08)',
              'rgba(11, 32, 57, 0.42)',
              'rgba(11, 32, 57, 0.88)',
            ]}
            locations={[0, 0.48, 1]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFill}
          />

          {/* Konten Kartu: Kategori di Atas, Judul & Meta Ringkas di Bawah */}
          <View style={styles.cardContent}>
            <View style={styles.categoryPill}>
              <Text style={styles.categoryText} numberOfLines={1}>
                {item.category}
              </Text>
            </View>

            <View style={styles.cardFooter}>
              <Text
                style={[
                  styles.articleTitle,
                  isCompactScreen && styles.articleTitleCompact,
                ]}
                numberOfLines={2}
                ellipsizeMode="tail"
              >
                {item.title}
              </Text>

              <View style={styles.metaRow}>
                <Text
                  style={styles.authorText}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {item.author_name || 'Tim Medis CareFam'}
                </Text>
                <View style={styles.readCue}>
                  <Text style={styles.readCueText}>Baca</Text>
                  <Ionicons
                    name="chevron-forward"
                    size={12}
                    color="#DCEAF8"
                  />
                </View>
              </View>
            </View>
          </View>
        </Pressable>
      );
    },
    [cardWidth, cardHeight, failedImageIds, handleImageError, isCompactScreen, onPressArticle]
  );

  return (
    <View style={styles.sectionWrapper}>
      {/* Header Section */}
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle} numberOfLines={1}>
          Berita & Edukasi Kesehatan
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Lihat semua artikel kesehatan"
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

      {/* State 1: LOADING */}
      {isLoading ? (
        <View style={[styles.stateCard, { height: cardHeight }]}>
          <ActivityIndicator size="small" color="#3878B8" />
          <Text style={styles.stateText}>Memuat artikel kesehatan...</Text>
        </View>
      ) : errorMessage ? (
        /* State 2: ERROR */
        <View style={styles.stateCard}>
          <Ionicons name="cloud-offline-outline" size={24} color="#3878B8" />
          <Text style={styles.stateTitle}>Gagal memuat artikel</Text>
          <Text style={styles.stateText}>{errorMessage}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Coba muat ulang artikel"
            onPress={onRetry}
            style={({ pressed }) => [
              styles.retryButton,
              { opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={styles.retryButtonText}>Coba Lagi</Text>
          </Pressable>
        </View>
      ) : articles.length === 0 ? (
        /* State 3: EMPTY */
        <View style={styles.stateCard}>
          <Ionicons name="document-text-outline" size={24} color="#3878B8" />
          <Text style={styles.stateTitle}>Belum ada artikel</Text>
          <Text style={styles.stateText}>
            Artikel kesehatan terbaru akan tampil di sini.
          </Text>
        </View>
      ) : (
        /* State 4: CAROUSEL HORIZONTAL */
        <>
          <FlatList
            ref={flatListRef}
            data={articles as HealthEducationArticle[]}
            keyExtractor={(item) => item.id}
            renderItem={renderCard}
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={snapInterval}
            snapToAlignment="start"
            decelerationRate="fast"
            contentContainerStyle={styles.carouselContent}
            ItemSeparatorComponent={() => <View style={{ width: CARD_GAP }} />}
            onScrollBeginDrag={handleScrollBeginDrag}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            onScrollEndDrag={handleScrollEndDrag}
            getItemLayout={(_, index) => ({
              length: snapInterval,
              offset: snapInterval * index,
              index,
            })}
          />

          {/* Pagination Indicator Minimalis */}
          {articles.length > 1 ? (
            <View style={styles.paginationRow}>
              {articles.map((item, index) => {
                const isActive = index === activeIndex;
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.paginationDot,
                      isActive
                        ? styles.paginationDotActive
                        : styles.paginationDotInactive,
                    ]}
                  />
                );
              })}
            </View>
          ) : null}
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  sectionWrapper: {
    marginBottom: 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  sectionTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 16.5,
    fontWeight: '700',
    color: '#0B2039',
    letterSpacing: -0.2,
  },
  seeAllButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
    paddingVertical: 4,
  },
  seeAllText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#3878B8',
  },
  carouselContent: {
    paddingHorizontal: 16,
  },
  cardContainer: {
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#0B2039',
    ...Platform.select({
      ios: {
        shadowColor: '#0B2039',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.12,
        shadowRadius: 14,
      },
      android: {
        elevation: 4,
      },
      web: {
        boxShadow: '0px 6px 16px rgba(11, 32, 57, 0.12)',
      },
    }),
  },
  fallbackOrbLarge: {
    position: 'absolute',
    top: -36,
    right: -24,
    width: 136,
    height: 136,
    borderRadius: 68,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  fallbackOrbSmall: {
    position: 'absolute',
    bottom: -30,
    left: -20,
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: 'rgba(220, 234, 248, 0.12)',
  },
  fallbackWatermark: {
    position: 'absolute',
    top: 16,
    right: 18,
  },
  cardContent: {
    flex: 1,
    justifyContent: 'space-between',
    padding: 15,
  },
  categoryPill: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.36)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  categoryText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  cardFooter: {
    gap: 6,
  },
  articleTitle: {
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  articleTitleCompact: {
    fontSize: 14.5,
    lineHeight: 19.5,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  authorText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    fontWeight: '500',
    color: 'rgba(220, 234, 248, 0.92)',
  },
  readCue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  readCueText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#DCEAF8',
  },
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
  },
  paginationDot: {
    height: 6,
    borderRadius: 3,
  },
  paginationDotActive: {
    width: 18,
    backgroundColor: '#0B2039',
  },
  paginationDotInactive: {
    width: 6,
    backgroundColor: '#C5D9EE',
  },
  stateCard: {
    marginHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E4EEF8',
    paddingVertical: 24,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  stateTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0B2039',
  },
  stateText: {
    fontSize: 12.5,
    color: '#53687E',
    textAlign: 'center',
    lineHeight: 18,
  },
  retryButton: {
    marginTop: 6,
    backgroundColor: '#0B2039',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryButtonText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
