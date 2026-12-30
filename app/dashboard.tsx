import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FamilyServicesGrid } from '../components/dashboard/FamilyServicesGrid';
import { HealthEducationCarousel } from '../components/dashboard/HealthEducationCarousel';
import {
  TodayReminderEntry,
  TodayRemindersSection,
} from '../components/dashboard/TodayRemindersSection';
import { UserDashboardHeader } from '../components/dashboard/UserDashboardHeader';
import { getFloatingNavBottomPadding } from '../components/navigation/FloatingBottomNav';
import { useAuth } from '../context/AuthContext';
import {
  getRecentPublishedArticles,
  subscribeEducationArticles,
  subscribeEducationArticlesRealtime,
} from '../services/educationService';
import {
  getUserDashboardData,
  UserDashboardData,
} from '../services/familyService';
import {
  getTodayUpcomingReminders,
  getUserHealthRemindersWithMeta,
  subscribeHealthReminders,
  subscribeHealthRemindersRealtime,
} from '../services/healthReminderService';
import { syncAllPersonalReminderNotificationsAsync } from '../services/localNotificationService';
import { subscribeUserProfile } from '../services/profileService';
import {
  DEFAULT_SYSTEM_SETTINGS,
  getSystemSettings,
  subscribeSystemSettings,
  SystemSettings,
} from '../services/systemSettingsService';
import { styles } from '../styles/userDashboard.styles';
import { HealthEducationArticle } from '../types/admin';

export default function UserDashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  // State data pengguna aktual dari database Supabase
  const [dashboardData, setDashboardData] = useState<UserDashboardData>({
    email: user?.email || '',
    callsign: (user?.user_metadata?.callsign as string | undefined) || 'Keluarga',
    fullName:
      (user?.user_metadata?.full_name as string | undefined) ||
      'Pengguna CareFam',
    phoneNumber:
      (user?.user_metadata?.phone_number as string | undefined) || null,
    avatarUrl:
      (user?.user_metadata?.avatar_url as string | undefined) || null,
    memberCount: 0,
    isLoading: true,
  });
  const [recentArticles, setRecentArticles] = useState<
    HealthEducationArticle[]
  >([]);
  const [isArticlesLoading, setIsArticlesLoading] = useState<boolean>(true);
  const [articlesError, setArticlesError] = useState<string | null>(null);
  const [todayReminders, setTodayReminders] = useState<TodayReminderEntry[]>(
    []
  );
  const [isRemindersLoading, setIsRemindersLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [headerRefreshTrigger, setHeaderRefreshTrigger] = useState(0);
  const [systemSettings, setSystemSettings] = useState<SystemSettings>(
    DEFAULT_SYSTEM_SETTINGS
  );

  const loadTodayReminders = useCallback(async () => {
    if (!user?.id) {
      setTodayReminders([]);
      setIsRemindersLoading(false);
      return;
    }
    setIsRemindersLoading(true);
    try {
      const fetchRes = await getUserHealthRemindersWithMeta(user.id);
      setTodayReminders(getTodayUpcomingReminders(fetchRes.items, 2));
      if (fetchRes.isAuthoritative) {
        void syncAllPersonalReminderNotificationsAsync(user.id, fetchRes.items, {
          isAuthoritative: true,
        });
      }
    } catch {
      setTodayReminders([]);
    } finally {
      setIsRemindersLoading(false);
    }
  }, [user?.id]);

  const loadArticles = useCallback(async (silent = false) => {
    if (!silent) {
      setIsArticlesLoading(true);
    }
    setArticlesError(null);
    try {
      const articles = await getRecentPublishedArticles(10);
      setRecentArticles(articles);
    } catch (err: unknown) {
      setArticlesError(
        err instanceof Error
          ? err.message
          : 'Tidak dapat memuat artikel kesehatan saat ini.'
      );
    } finally {
      if (!silent) {
        setIsArticlesLoading(false);
      }
    }
  }, []);

  const loadProfileHeaderData = useCallback(async () => {
    try {
      const data = await getUserDashboardData();
      setDashboardData(data);
    } catch {
      // Pertahankan state terakhir bila gagal sementara
    }
  }, []);

  // Memuat data aktual dari Supabase
  const loadData = useCallback(
    async (refresh = false) => {
      if (refresh) {
        setIsRefreshing(true);
        setHeaderRefreshTrigger((prev) => prev + 1);
      }
      try {
        const [, , , settingsRes] = await Promise.all([
          loadProfileHeaderData(),
          loadArticles(),
          loadTodayReminders(),
          getSystemSettings({ forceRefresh: refresh }),
        ]);
        setSystemSettings(settingsRes.settings);
      } finally {
        if (refresh) setIsRefreshing(false);
      }
    },
    [loadProfileHeaderData, loadArticles, loadTodayReminders]
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Sinkronisasi otomatis saat kembali ke Beranda (profil, pengingat, & artikel terbaru)
  useFocusEffect(
    useCallback(() => {
      void loadProfileHeaderData();
      void loadTodayReminders();
      void loadArticles(true);
    }, [loadProfileHeaderData, loadTodayReminders, loadArticles])
  );

  // Sinkronisasi instan saat Profil, Pengingat, atau Artikel Edukasi berubah
  useEffect(() => {
    const unsubReminders = subscribeHealthReminders(() => {
      void loadTodayReminders();
    });
    const unsubRealtime = user?.id
      ? subscribeHealthRemindersRealtime(user.id, () => {
          void loadTodayReminders();
        })
      : () => {};
    const unsubEducation = subscribeEducationArticles(() => {
      void loadArticles(true);
    });
    const unsubEducationRealtime = subscribeEducationArticlesRealtime(() => {
      void loadArticles(true);
    });
    const unsubProfile = subscribeUserProfile(() => {
      void loadProfileHeaderData();
    });
    const unsubSettings = subscribeSystemSettings((next) => {
      setSystemSettings(next);
    });
    return () => {
      unsubReminders();
      unsubRealtime();
      unsubEducation();
      unsubEducationRealtime();
      unsubProfile();
      unsubSettings();
    };
  }, [loadTodayReminders, loadProfileHeaderData, loadArticles, user?.id]);

  const displayName =
    dashboardData.fullName || dashboardData.callsign || 'Pengguna';
  const avatarUrl =
    dashboardData.avatarUrl ||
    (user?.user_metadata?.avatar_url as string | undefined) ||
    (user?.user_metadata?.picture as string | undefined);

  const handleOpenService = (route: string) => {
    if (route === '/family' || route === '/health-reminder') {
      router.replace(route);
      return;
    }
    router.push(route as any);
  };

  return (
    <View style={styles.container}>
      {/* Header Beranda: Sapaan, Avatar (-> Profil), & Cuaca + Lokasi */}
      <UserDashboardHeader
        displayName={displayName}
        avatarUrl={avatarUrl}
        isProfileLoading={dashboardData.isLoading}
        refreshTrigger={headerRefreshTrigger}
        onPressAvatar={() => router.replace('/profile')}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getFloatingNavBottomPadding(insets.bottom) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void loadData(true);
            }}
            colors={['#3878B8']}
            tintColor="#3878B8"
          />
        }
      >
        {systemSettings.maintenanceMode ? (
          <View style={styles.maintenanceBanner}>
            <Text style={styles.maintenanceTitle}>Info Pemeliharaan Sistem</Text>
            <Text style={styles.maintenanceText}>
              {systemSettings.maintenanceMessage}
            </Text>
          </View>
        ) : null}

        {/* Berita & Edukasi Kesehatan (Horizontal Carousel tepat di bawah Header) */}
        <HealthEducationCarousel
          articles={recentArticles}
          isLoading={isArticlesLoading}
          errorMessage={articlesError}
          onPressArticle={(articleId) =>
            router.push(`/education/${articleId}` as any)
          }
          onPressSeeAll={() => router.push('/education')}
          onRetry={() => {
            void loadArticles();
          }}
        />

        {/* Pengingat Hari Ini (Sinkron dengan Halaman Pengingat Kesehatan) */}
        <TodayRemindersSection
          entries={todayReminders}
          isLoading={isRemindersLoading}
          onPressSeeAll={() => router.replace('/health-reminder')}
          onPressReminder={(reminderId) =>
            router.push({
              pathname: '/health-reminder',
              params: { reminderId },
            })
          }
        />

        {/* Layanan Keluarga — Compact Shortcut Grid 3 × 2 */}
        <FamilyServicesGrid onPressService={handleOpenService} />
      </ScrollView>
    </View>
  );
}
