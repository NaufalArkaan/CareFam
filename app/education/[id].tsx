import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getUserArticleDetail } from '../../services/educationService';
import {
  educationColors,
  userEducationStyles as styles,
} from '../../styles/userEducation.styles';
import { HealthEducationArticle } from '../../types/admin';
import { triggerLightImpact } from '../../utils/haptics';

function getCategoryVisual(category: string): {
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

function formatFullDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  try {
    return new Date(dateStr).toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export default function UserEducationDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string }>();
  const articleId = params.id ? String(params.id).trim() : '';

  const [article, setArticle] = useState<HealthEducationArticle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    let isMounted = true;

    async function loadDetail() {
      if (!articleId) {
        if (isMounted) {
          setIsLoading(false);
          setErrorMessage('ID artikel tidak ditemukan.');
        }
        return;
      }

      setIsLoading(true);
      setErrorMessage(null);
      setImageFailed(false);

      try {
        const data = await getUserArticleDetail(articleId);
        if (isMounted) {
          if (!data) {
            setErrorMessage(
              'Artikel ini belum dipublikasikan atau telah ditarik dari publikasi.'
            );
          } else {
            setArticle(data);
          }
        }
      } catch (err: unknown) {
        if (isMounted) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Terjadi kesalahan saat memuat artikel edukasi.'
          );
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    void loadDetail();

    return () => {
      isMounted = false;
    };
  }, [articleId]);

  const handleBack = () => {
    void triggerLightImpact();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/education');
    }
  };

  const handleShare = async () => {
    if (!article) return;
    void triggerLightImpact();
    try {
      if (Platform.OS === 'web') {
        if (typeof navigator !== 'undefined' && navigator.clipboard) {
          await navigator.clipboard.writeText(
            `${article.title} - CareFam Edukasi Kesehatan`
          );
          window.alert('Ringkasan tautan artikel disalin ke clipboard.');
        } else {
          window.alert(`Bagikan: ${article.title}`);
        }
      } else {
        await Share.share({
          title: article.title,
          message: `${article.title}\n\n${article.summary}\n\nBaca artikel kesehatan keluarga di aplikasi CareFam.`,
        });
      }
    } catch {
      // Abaikan pembatalan share
    }
  };

  const topBar = (
    <View
      style={[
        styles.detailTopBar,
        { paddingTop: Math.max(insets.top + 8, 14) },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Kembali"
        style={({ pressed }) => [
          styles.detailIconBtn,
          pressed && { opacity: 0.78 },
        ]}
        onPress={handleBack}
      >
        <Ionicons name="arrow-back" size={16} color={educationColors.navy} />
        <Text style={styles.detailIconBtnText}>Artikel</Text>
      </Pressable>

      {article ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Bagikan artikel"
          style={({ pressed }) => [
            styles.detailIconBtn,
            pressed && { opacity: 0.78 },
          ]}
          onPress={() => {
            void handleShare();
          }}
        >
          <Ionicons
            name="share-outline"
            size={16}
            color={educationColors.secondary}
          />
          <Text
            style={[
              styles.detailIconBtnText,
              { color: educationColors.secondary },
            ]}
          >
            Bagikan
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  if (isLoading) {
    return (
      <View style={styles.detailContainer}>
        {topBar}
        <View style={styles.stateContainer}>
          <ActivityIndicator size="large" color={educationColors.secondary} />
          <Text style={styles.stateSubtitle}>
            Memuat naskah artikel kesehatan...
          </Text>
        </View>
      </View>
    );
  }

  if (errorMessage || !article) {
    return (
      <View style={styles.detailContainer}>
        {topBar}
        <View style={styles.stateContainer}>
          <View style={styles.stateIconCircle}>
            <Ionicons
              name="document-text-outline"
              size={26}
              color={educationColors.secondary}
            />
          </View>
          <Text style={styles.stateTitle}>Artikel Tidak Tersedia</Text>
          <Text style={styles.stateSubtitle}>
            {errorMessage || 'Artikel tidak ditemukan atau berstatus draf.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali ke daftar edukasi"
            style={styles.retryButton}
            onPress={() => router.replace('/education')}
          >
            <Text style={styles.retryButtonText}>Jelajahi Artikel Lain</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const visual = getCategoryVisual(article.category);
  const paragraphs = article.content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const hasImage = Boolean(article.image_url && !imageFailed);

  return (
    <View style={styles.detailContainer}>
      {topBar}

      <ScrollView
        contentContainerStyle={[
          styles.detailScroll,
          { paddingBottom: Math.max(insets.bottom + 28, 40) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {hasImage && article.image_url ? (
          <Image
            source={{ uri: article.image_url }}
            style={styles.detailHeroImage}
            resizeMode="cover"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <LinearGradient
            colors={visual.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.detailHeroFallback}
          >
            <View
              style={[
                styles.categoryPill,
                { backgroundColor: '#FFFFFF', alignSelf: 'flex-start' },
              ]}
            >
              <Ionicons name={visual.icon} size={14} color={visual.text} />
              <Text style={[styles.categoryPillText, { color: visual.text }]}>
                {article.category}
              </Text>
            </View>
          </LinearGradient>
        )}

        <View style={styles.detailHeaderContent}>
          <View style={styles.metaRow}>
            <View style={[styles.categoryPill, { backgroundColor: visual.bg }]}>
              <Ionicons name={visual.icon} size={12} color={visual.text} />
              <Text style={[styles.categoryPillText, { color: visual.text }]}>
                {article.category}
              </Text>
            </View>
            <Text style={styles.dateText}>
              {formatFullDate(article.published_at || article.created_at)}
            </Text>
          </View>

          <Text style={styles.detailTitle}>{article.title}</Text>

          <View style={styles.authorCard}>
            <View style={styles.authorAvatarBox}>
              <Ionicons name="medkit" size={18} color={educationColors.navy} />
            </View>
            <View style={{ flex: 1 }}>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
              >
                <Text style={styles.authorNameDetail}>
                  {article.author_name || 'Tim Medis CareFam'}
                </Text>
                <Ionicons name="checkmark-circle" size={14} color="#16A34A" />
              </View>
              <Text style={styles.authorRoleDetail}>
                CareFam Health Editorial • Terkurasi
              </Text>
            </View>
          </View>

          <View style={styles.summaryHighlightBox}>
            <Text style={styles.summaryHighlightTitle}>Ringkasan Utama</Text>
            <Text style={styles.summaryHighlightText}>{article.summary}</Text>
          </View>
        </View>

        <View style={styles.contentBody}>
          {paragraphs.map((paragraph, index) => (
            <Text key={index} style={styles.contentParagraph}>
              {paragraph}
            </Text>
          ))}
        </View>

        {/* Disclaimer Kesehatan ditempatkan di Detail Artikel (bukan Dashboard Utama) */}
        <View style={styles.disclaimerBox}>
          <View style={styles.disclaimerHeader}>
            <Ionicons name="shield-checkmark" size={17} color="#92400E" />
            <Text style={styles.disclaimerTitle}>Catatan Medis CareFam</Text>
          </View>
          <Text style={styles.disclaimerText}>
            Informasi ini disajikan sebagai edukasi kesehatan keluarga dan bukan pengganti pemeriksaan langsung, diagnosis, maupun terapi dari dokter atau tenaga kesehatan berizin.
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kembali ke daftar edukasi"
          style={styles.backToTopButton}
          onPress={() => router.replace('/education')}
        >
          <Ionicons
            name="arrow-back"
            size={16}
            color={educationColors.navy}
          />
          <Text style={styles.backToTopText}>Kembali ke Daftar Artikel</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}
