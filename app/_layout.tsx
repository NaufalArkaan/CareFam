import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import {
  Stack,
  usePathname,
  useRootNavigationState,
  useRouter,
  useSegments,
} from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, StyleSheet, View } from "react-native";
import { SplashScreenView } from "../components/common/SplashScreenView";
import { FloatingBottomNav } from "../components/navigation/FloatingBottomNav";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { setPendingRecoveryUrl } from "../services/authService";
import { subscribeFamilyMembershipChanged } from "../services/familyService";
import { isIncomingRecoveryDeepLink } from "../utils/passwordRecovery";
import {
  clearUserScopedLocalNotificationsAsync,
  configureForegroundNotificationHandler,
  ensureAllCareFamNotificationChannelsAsync,
  markReminderNotificationDelivered,
  syncHealthRemindersForUserAsync,
} from "../services/localNotificationService";
import {
  extractNotificationResponseData,
  routeToNotificationDestination,
} from "../services/notificationRoutingService";
import {
  isRemotePushSupportedInCurrentRuntime,
  recordIncomingNotification,
  subscribeToPushTokenRefresh,
  syncExistingPushTokenIfGrantedAsync,
} from "../services/pushNotificationService";

// Tahan native splash screen agar tidak tertutup sebelum custom splash siap (Hanya native Android & iOS)
if (Platform.OS !== "web") {
  SplashScreen.preventAutoHideAsync().catch(() => {});
}

// RUBRIK Modul 6 (Naufal): Konfigurasi Foreground Notification Handler satu kali di tingkat aplikasi (di luar komponen React)
configureForegroundNotificationHandler();

// Flag tingkat modul: menandakan apakah splash screen cold start sudah pernah selesai
let isColdStartSplashFinished = false;

// Deduplikasi tingkat modul agar cold-start / hot reload tidak memicu navigasi ganda
const handledNotificationKeys = new Set<string>();

interface PendingNotificationTap {
  key: string;
  data: unknown;
  source: "background_tap" | "cold_start";
}

/**
 * Route Protection Guard & Splash Transition Controller
 * Mengonsumsi AuthContext dan useSegments() dari Expo Router untuk mengamankan navigasi,
 * serta memastikan Splash Screen HANYA muncul pada saat Cold Start (buka aplikasi pertama kali),
 * dan TIDAK PERNAH muncul lagi saat logout atau berpindah rute.
 */
function RootNavigation() {
  const {
    session,
    user,
    isAdmin,
    isPasswordRecovery,
    isLoading,
    setPasswordRecoveryMode,
  } = useAuth();
  const segments = useSegments();
  const pathname = usePathname();
  const rootNavigationState = useRootNavigationState();
  const router = useRouter();
  const isRouterReady = Boolean(rootNavigationState?.key);

  // State untuk mengontrol keberadaan custom splash screen di memori (Hanya saat Cold Start)
  const [isSplashMounted, setIsSplashMounted] = useState(
    !isColdStartSplashFinished
  );

  // Antrean respons notifikasi yang menunggu router & status auth siap
  const [pendingNotification, setPendingNotification] =
    useState<PendingNotificationTap | null>(null);
  const previousUserIdRef = useRef<string | null>(null);

  // Tangkap deep link pemulihan kata sandi (cold start & warm start) tanpa membocorkan token ke log
  useEffect(() => {
    const handleIncomingUrl = (url: string | null) => {
      if (!url || !isIncomingRecoveryDeepLink(url)) {
        return;
      }
      setPendingRecoveryUrl(url);
      setPasswordRecoveryMode(true);
      if (isRouterReady && pathname !== "/reset-password") {
        router.replace("/reset-password");
      }
    };

    if (Platform.OS !== "web") {
      Linking.getInitialURL()
        .then((initialUrl) => {
          handleIncomingUrl(initialUrl);
        })
        .catch(() => {});

      const urlSub = Linking.addEventListener("url", (event) => {
        handleIncomingUrl(event.url);
      });

      return () => {
        urlSub.remove();
      };
    }

    return undefined;
  }, [isRouterReady, pathname, router, setPasswordRecoveryMode]);

  // Isolasi & pembersihan notifikasi lokal milik akun sebelumnya saat logout / berganti akun
  useEffect(() => {
    if (isLoading || isPasswordRecovery) return;
    const currentUserId = session && user ? user.id : null;
    const prevUserId = previousUserIdRef.current;

    if (prevUserId && prevUserId !== currentUserId) {
      void clearUserScopedLocalNotificationsAsync(prevUserId);
    }

    if (
      currentUserId &&
      currentUserId !== prevUserId &&
      isRemotePushSupportedInCurrentRuntime()
    ) {
      void syncExistingPushTokenIfGrantedAsync();
    }

    if (currentUserId && currentUserId !== prevUserId) {
      const displayName =
        (user?.user_metadata?.full_name as string | undefined) ||
        (user?.user_metadata?.callsign as string | undefined) ||
        "Keluarga";
      void syncHealthRemindersForUserAsync({
        userId: currentUserId,
        displayName,
      });
    }

    previousUserIdRef.current = currentUserId;
  }, [isLoading, isPasswordRecovery, session, user]);

  // Sinkronisasi ulang pengingat lokal & pembersihan orphan saat aplikasi aktif kembali dari background
  // atau saat keanggotaan grup keluarga berubah (tanpa mengganggu mekanisme Emergency SOS)
  useEffect(() => {
    if (isLoading || isPasswordRecovery || !session || !user) return;
    const activeUserId = user.id;
    const displayName =
      (user.user_metadata?.full_name as string | undefined) ||
      (user.user_metadata?.callsign as string | undefined) ||
      "Keluarga";

    let lastAppState = AppState.currentState;
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (lastAppState !== "active" && nextState === "active") {
        void syncHealthRemindersForUserAsync({
          userId: activeUserId,
          displayName,
        });
      }
      lastAppState = nextState;
    });

    const unsubFamily = subscribeFamilyMembershipChanged(() => {
      void syncHealthRemindersForUserAsync({
        userId: activeUserId,
        displayName,
      });
    });

    return () => {
      appStateSub.remove();
      unsubFamily();
    };
  }, [isLoading, isPasswordRecovery, session, user]);

  // Sinkronkan ulang token push secara otomatis ketika FCM/APNs melakukan rotasi token saat sesi aktif
  // (hanya pada Development Build / Production Build di perangkat fisik; dilewati pada Expo Go & Web)
  useEffect(() => {
    if (
      isLoading ||
      isPasswordRecovery ||
      !session ||
      !user ||
      !isRemotePushSupportedInCurrentRuntime()
    ) {
      return;
    }
    return subscribeToPushTokenRefresh();
  }, [isLoading, isPasswordRecovery, session, user]);

  // Sembunyikan native splash screen begitu JS engine siap & siapkan Android notification channels CareFam
  useEffect(() => {
    if (Platform.OS !== "web") {
      SplashScreen.hideAsync().catch(() => {});
      void ensureAllCareFamNotificationChannelsAsync();
    }
  }, []);

  // CHECKPOINT 2 & 4: Pasang listener notifikasi SEKALI saat mount & bersihkan dengan .remove()
  useEffect(() => {
    if (Platform.OS === "web") {
      return;
    }

    let isMounted = true;

    const enqueueNotificationTap = (
      response: Notifications.NotificationResponse,
      source: "background_tap" | "cold_start"
    ) => {
      const notifId = response.notification.request.identifier;
      const dedupeKey = notifId
        ? `${notifId}:${response.actionIdentifier}`
        : `${source}:${response.notification.date}`;

      if (handledNotificationKeys.has(dedupeKey)) {
        return;
      }
      if (handledNotificationKeys.size >= 100) {
        handledNotificationKeys.clear();
      }
      handledNotificationKeys.add(dedupeKey);

      recordIncomingNotification(response.notification, source);

      if (isMounted) {
        setPendingNotification({
          key: dedupeKey,
          data: extractNotificationResponseData(response),
          source,
        });
      }
    };

    // 1. Foreground: notifikasi tiba saat aplikasi aktif (tampilan banner diatur handler Naufal)
    const receivedSub = Notifications.addNotificationReceivedListener(
      (notification) => {
        markReminderNotificationDelivered(notification.request.content.data);
        recordIncomingNotification(notification, "foreground");
      }
    );

    // 2. Background / Tap: pengguna mengetuk notifikasi saat aplikasi aktif/latar belakang
    const responseSub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        enqueueNotificationTap(response, "background_tap");
      }
    );

    // 3. Cold-Start: memeriksa respons yang meluncurkan aplikasi dari kondisi dihentikan
    Notifications.getLastNotificationResponseAsync()
      .then((lastResponse) => {
        if (isMounted && lastResponse) {
          enqueueNotificationTap(lastResponse, "cold_start");
        }
      })
      .catch(() => {
        // Abaikan jika platform tidak menyediakan last notification response
      });

    // CHECKPOINT 4: Bersihkan setiap subscription dengan .remove() saat unmount
    return () => {
      isMounted = false;
      receivedSub.remove();
      responseSub.remove();
    };
  }, []);

  // CHECKPOINT 3: Eksekusi perutean notifikasi secara aman setelah router & Auth Guard siap
  useEffect(() => {
    if (!pendingNotification || isLoading || isPasswordRecovery || !isRouterReady) {
      return;
    }

    const currentSegments: readonly string[] = segments;
    const firstSegment = currentSegments[0];
    const inPublicAuthGroup =
      firstSegment === "login" ||
      firstSegment === "forgot-password" ||
      firstSegment === "reset-password";
    const isAtRootIndex = firstSegment === undefined || firstSegment === "index";

    const isAuthenticated = Boolean(session && user);
    if (!isAuthenticated) {
      setPendingNotification(null);
      return;
    }

    // Tunggu Auth Guard memindahkan layar dari '/' atau '/login' ke homeRoute terlebih dahulu
    if (inPublicAuthGroup || isAtRootIndex) {
      return;
    }

    const tapToRoute = pendingNotification;
    setPendingNotification(null);

    routeToNotificationDestination({
      data: tapToRoute.data,
      router,
      isAuthenticated,
      isAdmin,
      isRouterReady,
      currentPathname: pathname,
    });
  }, [
    pendingNotification,
    isLoading,
    isPasswordRecovery,
    isRouterReady,
    session,
    user,
    isAdmin,
    segments,
    pathname,
    router,
  ]);

  useEffect(() => {
    // 1. Tahan seluruh proses redirect selama pemulihan sesi awal (rehydration) dan pemuatan peran profil
    if (isLoading) return;

    const currentSegments: readonly string[] = segments;
    const firstSegment = currentSegments[0];

    // Identifikasi rute autentikasi publik
    const inPublicAuthGroup =
      firstSegment === "login" ||
      firstSegment === "forgot-password" ||
      firstSegment === "reset-password";

    // Evaluasi status autentikasi user
    const isAuthenticated = Boolean(session && user);

    // Tentukan route tujuan utama berdasarkan peran otoritatif dari public.profiles
    const homeRoute = isAdmin ? "/admin/dashboard" : "/dashboard";

    // 1b. KONDISI KHUSUS: Mode pemulihan kata sandi (PASSWORD_RECOVERY)
    // Jangan pernah mengalihkan pengguna ke Dashboard sebelum kata sandi baru disimpan.
    if (isPasswordRecovery) {
      if (firstSegment !== "reset-password") {
        router.replace("/reset-password");
      }
      return;
    }

    // Biarkan layar reset-password menyelesaikan verifikasi tautan secara mandiri
    if (firstSegment === "reset-password") {
      return;
    }

    // 2. KONDISI: Belum login (Guest / Sesi kedaluwarsa / Setelah Logout)
    if (!isAuthenticated) {
      if (!inPublicAuthGroup) {
        router.replace("/login");
      }
      return;
    }

    // 3. KONDISI: Sudah login (Authenticated)
    // Jika masih berada di rute login/forgot publik atau di root ('/' atau 'index'):
    if (
      firstSegment === "login" ||
      firstSegment === "forgot-password" ||
      firstSegment === undefined ||
      firstSegment === "index"
    ) {
      router.replace(homeRoute);
      return;
    }

    // 4. KONDISI: Proteksi Peran
    // Jika pengguna biasa mencoba mengakses area rute '/admin/*' (termasuk via URL langsung)
    if (!isAdmin && firstSegment === "admin") {
      router.replace("/dashboard");
      return;
    }
  }, [session, user, isAdmin, isPasswordRecovery, isLoading, segments, router]);

  const isAuthenticatedUser = Boolean(
    session && user && !isAdmin && !isPasswordRecovery
  );

  return (
    <View style={styles.rootContainer}>
      {/* Status Bar cross-platform: ikon gelap pada latar belakang putih */}
      <StatusBar style="dark" />

      {/* Stack Navigator Utama */}
      <Stack
        screenOptions={{
          headerShown: false,
          animation: "fade", // Transisi navigasi yang lembut
        }}
      >
        {/* Rute Utama & Autentikasi */}
        <Stack.Screen name="index" options={{ title: "CareFam" }} />
        <Stack.Screen name="login" options={{ title: "Masuk" }} />
        <Stack.Screen
          name="forgot-password"
          options={{ title: "Lupa Kata Sandi" }}
        />
        <Stack.Screen
          name="reset-password"
          options={{ title: "Atur Ulang Kata Sandi" }}
        />
        <Stack.Screen name="dashboard" options={{ title: "Dashboard" }} />
        <Stack.Screen name="profile" options={{ title: "Profil" }} />
        <Stack.Screen
          name="hospital-finder"
          options={{ title: "Hospital Finder" }}
        />
        <Stack.Screen
          name="hospitals/[id]"
          options={{ title: "Detail Fasilitas Kesehatan" }}
        />
        <Stack.Screen
          name="emergency-sos"
          options={{ title: "Emergency SOS (Simulasi)" }}
        />
        <Stack.Screen
          name="health-reminder"
          options={{ title: "Pengingat Kesehatan" }}
        />
        <Stack.Screen
          name="notification-settings"
          options={{ title: "Pengaturan Notifikasi" }}
        />
        <Stack.Screen
          name="push-notifications"
          options={{ title: "Push Notification" }}
        />
        <Stack.Screen
          name="reports"
          options={{ title: "Laporan & Bantuan" }}
        />

        {/* Fitur Family Management (Modul 2) */}
        <Stack.Screen
          name="family/index"
          options={{ title: "Keluarga Saya" }}
        />
        <Stack.Screen name="family/add" options={{ title: "Tambah Anggota" }} />
        <Stack.Screen
          name="family/[id]"
          options={{ title: "Detail Anggota" }}
        />

        {/* Fitur Rekam Medis */}
        <Stack.Screen
          name="medical-records/index"
          options={{ title: "Rekam Medis" }}
        />
        <Stack.Screen
          name="medical-records/add"
          options={{ title: "Tambah Rekam Medis" }}
        />
        <Stack.Screen
          name="medical-records/edit"
          options={{ title: "Edit Rekam Medis" }}
        />
        <Stack.Screen
          name="medical-records/[id]"
          options={{ title: "Detail Rekam Medis" }}
        />

        {/* Rute Admin (dilindungi AdminRouteLayout & Auth Guard) */}
        <Stack.Screen name="admin" options={{ title: "Panel Admin" }} />
      </Stack>

      {/* Floating Bottom Navigation (hanya tampil pada 4 tab utama user) */}
      {isAuthenticatedUser && !isSplashMounted ? <FloatingBottomNav /> : null}

      {/* Overlay Splash Screen CareFam: HANYA Cold Start Pertama Kali */}
      {isSplashMounted ? (
        <SplashScreenView
          isLoading={isLoading}
          onAnimationFinish={() => {
            isColdStartSplashFinished = true;
            setIsSplashMounted(false);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rootContainer: {
    flex: 1,
    backgroundColor: "#FFFFFF", // Warna dasar putih harmonis identik dengan Splash Screen
  },
});

/**
 * Root Provider
 * AuthProvider membungkus seluruh hierarki navigasi pada level terluar aplikasi.
 */
export default function RootLayout() {
  return (
    <AuthProvider>
      <RootNavigation />
    </AuthProvider>
  );
}
