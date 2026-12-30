import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getUserPublishedArticles,
  subscribeEducationArticles,
  subscribeEducationArticlesRealtime,
} from '../../services/educationService';
import {
  educationColors,
  userEducationStyles as styles,
} from '../../styles/userEducation.styles';
import {
  EducationCategory,
  HealthEducationArticle,
} from '../../types/admin';
import {
  triggerLightImpact,
  triggerSelectionHaptic,
} from '../../utils/haptics';

const CATEGORIES: ReadonlyArray<'all' | EducationCategory> = [
  'all',
  'Nutrisi',
  'Kesehatan Anak',
  'Lansia',
  'Penyakit Kronis',
  'Gaya Hidup',
  'Umum',
];

function getCategoryVisual(category: EducationCategory): {
  bg: string;
  text: string;
  icon: keyof typeof Ionicons.glyphMap;
  gradient: readonly [string, string];
} {
  switch (category) {
    case 'Nutrisi':
      return {
        bg: '#EAF7EE',
        text: '#15803D',
        icon: 'nutrition-outline',
        gradient: ['#D1FAE5', '#ECFDF5'],
      };
    case 'Kesehatan Anak':
      return {
        bg: '#E8F2FD',
        text: '#2563EB',
        icon: 'happy-outline',
        gradient: ['#DBEAFE', '#EFF6FF'],
      };
    case 'Lansia':
      return {
        bg: '#F3EEFD',
        text: '#7C3AED',
        icon: 'heart-outline',
        gradient: ['#EDE9FE', '#F5F3FF'],
      };
    case 'Penyakit Kronis':
      return {
        bg: '#FFF2E8',
        text: '#C2410C',
        icon: 'pulse-outline',
        gradient: ['#FFEDD5', '#FFF7ED'],
      };
    case 'Gaya Hidup':
      return {
        bg: '#E6F8FB',
        text: '#0E7490',
        icon: 'fitness-outline',
        gradient: ['#CFFAFE', '#ECFEFF'],
      };
    default:
      return {
        bg: '#EDF2F7',
        text: '#334155',
        icon: 'book-outline',
        gradient: ['#DCEAF8', '#F2F7FD'],
      };
  }
}

function formatArticleDate(dateStr?: string | null): string {
  if (!dateStr) return '';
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

function estimateReadMinutes(content: string): number {
  const words = content.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 180));
}

export default function UserEducationListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [searchQuery, setSearchQuery] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [articles, setArticles] = useState<HealthEducationArticle[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const currentPageRef = useRef<number>(1);
  const hasLoadedOnceRef = useRef<boolean>(false);

  const loadArticles = useCallback(
    async (targetPage: number = 1, isRefresh: boolean = false) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setErrorMessage(null);

      try {
        const result = await getUserPublishedArticles({
          search: appliedSearch,
          categoryFilter: selectedCategory,
          page: targetPage,
          pageSize,
        });

        setArticles(result.articles);
        setTotalCount(result.totalCount);
        setTotalPages(result.totalPages);
        setPage(result.page);
        currentPageRef.current = result.page;
        hasLoadedOnceRef.current = true;
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Gagal memuat artikel edukasi. Silakan periksa koneksi Anda.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [appliedSearch, selectedCategory]
  );

  useEffect(() => {
    void loadArticles(1);
  }, [loadArticles]);

  useFocusEffect(
    useCallback(() => {
      if (!hasLoadedOnceRef.current) return;
      void loadArticles(currentPageRef.current, true);
    }, [loadArticles])
  );

  useEffect(() => {
    const unsubLocal = subscribeEducationArticles(() => {
      void loadArticles(1, true);
    });
    const unsubRealtime = subscribeEducationArticlesRealtime(() => {
      void loadArticles(1, true);
    });
    return () => {
      unsubLocal();
      unsubRealtime();
    };
  }, [loadArticles]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/dashboard');
    }
  };

  const handleOpenArticle = (articleId: string) => {
    void triggerLightImpact();
    router.push({ pathname: '/education/[id]', params: { id: articleId } });
  };

  const markImageFailed = (id: string) => {
    setFailedImages((prev) => ({ ...prev, [id]: true }));
  };

  const showFeaturedLayout = page === 1 && articles.length > 0;
  const featuredArticle = showFeaturedLayout ? articles[0] : null;
  const listArticles = showFeaturedLayout ? articles.slice(1) : articles;

  const renderFeaturedCard = (article: HealthEducationArticle) => {
    const visual = getCategoryVisual(article.category);
    const hasImage = Boolean(article.image_url && !failedImages[article.id]);

    return (
      <View style={{ gap: 10 }}>
        <View style={styles.sectionLabelRow}>
          <Text style={styles.sectionLabel}>Artikel Pilihan</Text>
          <Text style={styles.dateText}>
            {estimateReadMinutes(article.content)} mnt baca
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Baca artikel unggulan ${article.title}`}
          style={({ pressed }) => [
            styles.featuredCard,
            pressed && { opacity: 0.93 },
          ]}
          onPress={() => handleOpenArticle(article.id)}
        >
          <View style={styles.featuredMediaBox}>
            {hasImage && article.image_url ? (
              <Image
                source={{ uri: article.image_url }}
                style={styles.featuredImage}
                resizeMode="cover"
                onError={() => markImageFailed(article.id)}
              />
            ) : (
              <LinearGradient
                colors={visual.gradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.featuredFallback}
              >
                <View style={{ alignSelf: 'flex-end' }}>
                  <Ionicons name={visual.icon} size={44} color={visual.text} />
                </View>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: visual.text,
                  }}
                >
                  CareFam Health Editorial
                </Text>
              </LinearGradient>
            )}
            <View style={styles.featuredOverlayBadge}>
              <Text style={styles.featuredOverlayText}>TERBARU</Text>
            </View>
          </View>

          <View style={styles.featuredBody}>
            <View style={styles.metaRow}>
              <View
                style={[styles.categoryPill, { backgroundColor: visual.bg }]}
              >
                <Ionicons name={visual.icon} size={12} color={visual.text} />
                <Text style={[styles.categoryPillText, { color: visual.text }]}>
                  {article.category}
                </Text>
              </View>
              <Text style={styles.dateText}>
                {formatArticleDate(article.published_at || article.created_at)}
              </Text>
            </View>

            <Text style={styles.featuredTitle} numberOfLines={2}>
              {article.title}
            </Text>
            <Text style={styles.featuredSummary} numberOfLines={2}>
              {article.summary}
            </Text>

            <View
              style={[
                styles.metaRow,
                {
                  marginTop: 4,
                  paddingTop: 10,
                  borderTopWidth: 1,
                  borderTopColor: '#F1F5F9',
                },
              ]}
            >
              <View style={styles.authorRow}>
                <Ionicons
                  name="checkmark-circle"
                  size={15}
                  color={educationColors.secondary}
                />
                <Text style={styles.authorText} numberOfLines={1}>
                  {article.author_name || 'Tim Medis CareFam'}
                </Text>
              </View>

              <View style={styles.readMoreRow}>
                <Text style={styles.readMoreText}>Baca</Text>
                <Ionicons
                  name="arrow-forward"
                  size={14}
                  color={educationColors.secondary}
                />
              </View>
            </View>
          </View>
        </Pressable>

        {listArticles.length > 0 ? (
          <View style={[styles.sectionLabelRow, { marginTop: 6 }]}>
            <Text style={styles.sectionLabel}>Artikel Lainnya</Text>
          </View>
        ) : null}
      </View>
    );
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
                color={educationColors.navy}
              />
              <Text style={styles.headerBackText}>Kembali</Text>
            </Pressable>

            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{totalCount} Artikel</Text>
            </View>
          </View>

          <Text style={styles.headerTitle}>Edukasi Kesehatan</Text>
          <Text style={styles.headerSubtitle}>
            Artikel kesehatan keluarga yang dikurasi tim medis CareFam.
          </Text>

          <View style={styles.searchContainer}>
            <Ionicons
              name="search-outline"
              size={18}
              color={educationColors.mutedLight}
            />
            <TextInput
              style={styles.searchInput}
              placeholder="Cari topik, nutrisi, atau panduan..."
              placeholderTextColor={educationColors.mutedLight}
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={() => setAppliedSearch(searchQuery.trim())}
              returnKeyType="search"
            />
            {searchQuery.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hapus pencarian"
                style={styles.clearSearchButton}
                onPress={() => {
                  setSearchQuery('');
                  setAppliedSearch('');
                }}
              >
                <Ionicons
                  name="close-circle"
                  size={18}
                  color={educationColors.mutedLight}
                />
              </Pressable>
            ) : null}
          </View>
        </LinearGradient>
      </View>

      {/* Filter Kategori Horizontal */}
      <View style={styles.categoriesWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesScroll}
        >
          {CATEGORIES.map((cat) => {
            const isSelected = selectedCategory === cat;
            const label = cat === 'all' ? 'Semua' : cat;

            return (
              <Pressable
                key={cat}
                accessibilityRole="button"
                accessibilityLabel={`Kategori ${label}`}
                style={[
                  styles.categoryChip,
                  isSelected && styles.categoryChipActive,
                ]}
                onPress={() => {
                  if (selectedCategory !== cat) {
                    void triggerSelectionHaptic();
                    setSelectedCategory(cat);
                  }
                }}
              >
                <Text
                  style={[
                    styles.categoryChipText,
                    isSelected && styles.categoryChipTextActive,
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Konten Artikel */}
      {isLoading && !isRefreshing ? (
        <View style={styles.stateContainer}>
          <ActivityIndicator size="large" color={educationColors.secondary} />
          <Text style={styles.stateSubtitle}>
            Memuat artikel edukasi kesehatan...
          </Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.stateContainer}>
          <View style={[styles.stateIconCircle, { backgroundColor: '#FEF2F2' }]}>
            <Ionicons name="alert-circle-outline" size={28} color="#DC2626" />
          </View>
          <Text style={styles.stateTitle}>Gagal Memuat Artikel</Text>
          <Text style={styles.stateSubtitle}>{errorMessage}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Coba lagi"
            style={styles.retryButton}
            onPress={() => {
              void loadArticles(1);
            }}
          >
            <Text style={styles.retryButtonText}>Coba Lagi</Text>
          </Pressable>
        </View>
      ) : articles.length === 0 ? (
        <View style={styles.stateContainer}>
          <View style={styles.stateIconCircle}>
            <Ionicons
              name="newspaper-outline"
              size={26}
              color={educationColors.secondary}
            />
          </View>
          <Text style={styles.stateTitle}>Artikel Tidak Ditemukan</Text>
          <Text style={styles.stateSubtitle}>
            {appliedSearch
              ? `Tidak ada artikel yang cocok dengan kata kunci "${appliedSearch}".`
              : 'Belum ada artikel yang dipublikasikan untuk kategori ini.'}
          </Text>
          {appliedSearch || selectedCategory !== 'all' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tampilkan semua topik"
              style={styles.retryButton}
              onPress={() => {
                setSearchQuery('');
                setAppliedSearch('');
                setSelectedCategory('all');
              }}
            >
              <Text style={styles.retryButtonText}>Tampilkan Semua</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <FlatList
          data={listArticles}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom + 24, 32) },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => {
                void loadArticles(1, true);
              }}
              colors={[educationColors.secondary]}
              tintColor={educationColors.secondary}
            />
          }
          ListHeaderComponent={
            featuredArticle ? renderFeaturedCard(featuredArticle) : undefined
          }
          renderItem={({ item }) => {
            const visual = getCategoryVisual(item.category);
            const hasImage = Boolean(item.image_url && !failedImages[item.id]);

            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Baca artikel ${item.title}`}
                style={({ pressed }) => [
                  styles.compactCard,
                  pressed && { opacity: 0.9 },
                ]}
                onPress={() => handleOpenArticle(item.id)}
              >
                <View style={styles.compactThumbBox}>
                  {hasImage && item.image_url ? (
                    <Image
                      source={{ uri: item.image_url }}
                      style={styles.compactThumbImage}
                      resizeMode="cover"
                      onError={() => markImageFailed(item.id)}
                    />
                  ) : (
                    <LinearGradient
                      colors={visual.gradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.compactThumbFallback}
                    >
                      <Ionicons
                        name={visual.icon}
                        size={26}
                        color={visual.text}
                      />
                    </LinearGradient>
                  )}
                </View>

                <View style={styles.compactBody}>
                  <View style={styles.metaRow}>
                    <View
                      style={[
                        styles.categoryPill,
                        { backgroundColor: visual.bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.categoryPillText,
                          { color: visual.text },
                        ]}
                      >
                        {item.category}
                      </Text>
                    </View>
                    <Text style={styles.dateText}>
                      {formatArticleDate(item.published_at || item.created_at)}
                    </Text>
                  </View>

                  <Text style={styles.compactTitle} numberOfLines={2}>
                    {item.title}
                  </Text>

                  <Text style={styles.compactMetaLine} numberOfLines={1}>
                    {item.author_name || 'Tim Medis CareFam'} •{' '}
                    {estimateReadMinutes(item.content)} mnt baca
                  </Text>
                </View>
              </Pressable>
            );
          }}
          ListFooterComponent={
            totalPages > 1 ? (
              <View style={styles.paginationRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Halaman sebelumnya"
                  style={[
                    styles.paginationButton,
                    page <= 1 && styles.paginationButtonDisabled,
                  ]}
                  onPress={() => {
                    if (page > 1) void loadArticles(page - 1);
                  }}
                  disabled={page <= 1}
                >
                  <Ionicons
                    name="chevron-back"
                    size={16}
                    color={educationColors.navy}
                  />
                </Pressable>

                <Text style={styles.paginationText}>
                  {page} / {totalPages}
                </Text>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Halaman berikutnya"
                  style={[
                    styles.paginationButton,
                    page >= totalPages && styles.paginationButtonDisabled,
                  ]}
                  onPress={() => {
                    if (page < totalPages) void loadArticles(page + 1);
                  }}
                  disabled={page >= totalPages}
                >
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={educationColors.navy}
                  />
                </Pressable>
              </View>
            ) : undefined
          }
        />
      )}
    </View>
  );
}
