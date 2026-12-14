import * as Notifications from "expo-notifications";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { SplashScreenView } from "../components/common/SplashScreenView";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { configureForegroundNotificationHandler } from "../services/localNotificationService";
import { recordIncomingNotification } from "../services/pushNotificationService";

// Tahan native splash screen agar tidak tertutup sebelum custom splash siap (Hanya native Android & iOS)
if (Platform.OS !== "web") {
  SplashScreen.preventAutoHideAsync().catch(() => {});
}

// RUBRIK Modul 6 (Naufal): Konfigurasi Foreground Notification Handler satu kali di tingkat aplikasi (di luar komponen React)
configureForegroundNotificationHandler();

// Flag tingkat modul: menandakan apakah splash screen cold start sudah pernah selesai
let isColdStartSplashFinished = false;

/**
 * Route Protection Guard & Splash Transition Controller
 * Mengonsumsi AuthContext dan useSegments() dari Expo Router untuk mengamankan navigasi,
 * serta memastikan Splash Screen HANYA muncul pada saat Cold Start (buka aplikasi pertama kali),
 * dan TIDAK PERNAH muncul lagi saat logout atau berpindah rute.
 */
function RootNavigation() {
  const { session, user, isLoading } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  // State untuk mengontrol keberadaan custom splash screen di memori (Hanya saat Cold Start)
  const [isSplashMounted, setIsSplashMounted] = useState(
    !isColdStartSplashFinished
  );

  // Deduplikasi ID notifikasi agar interaksi background/cold-start tidak menavigasi ganda
  const handledNotificationIdsRef = useRef<Set<string>>(new Set());

  // Sembunyikan native splash screen begitu JS engine siap (Hanya native Android & iOS)
  useEffect(() => {
    if (Platform.OS !== "web") {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, []);

  // Penanganan notifikasi cross-platform: Foreground, Background (ketukan), dan Closed (Cold-Start)
  useEffect(() => {
    if (Platform.OS === "web" || isLoading) {
      return;
    }

    const isAuthenticated = Boolean(session && user);

    const handleNotificationTap = (
      response: Notifications.NotificationResponse,
      source: "background_tap" | "cold_start"
    ) => {
      const notifId = response.notification.request.identifier;
      if (handledNotificationIdsRef.current.has(notifId)) {
        return;
      }
      handledNotificationIdsRef.current.add(notifId);

      const summary = recordIncomingNotification(response.notification, source);
      if (isAuthenticated && summary.targetRoute) {
        router.push(summary.targetRoute);
      }
    };

    // 1. Foreground: notifikasi diterima saat aplikasi aktif
    const receivedSub = Notifications.addNotificationReceivedListener(
      (notification) => {
        recordIncomingNotification(notification, "foreground");
      }
    );

    // 2. Background: pengguna mengetuk notifikasi saat aplikasi di latar belakang
    const responseSub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        handleNotificationTap(response, "background_tap");
      }
    );

    // 3. Closed / Cold-Start: aplikasi diluncurkan dari ketukan notifikasi saat tertutup
    let isMounted = true;
    Notifications.getLastNotificationResponseAsync()
      .then((lastResponse) => {
        if (isMounted && lastResponse) {
          handleNotificationTap(lastResponse, "cold_start");
        }
      })
      .catch(() => {
        // Abaikan jika platform tidak menyediakan last notification response
      });

    return () => {
      isMounted = false;
      receivedSub.remove();
      responseSub.remove();
    };
  }, [isLoading, session, user, router]);

  useEffect(() => {
    // 1. Tahan seluruh proses redirect selama pemulihan sesi awal (rehydration)
    if (isLoading) return;

    const currentSegments: readonly string[] = segments;
    const firstSegment = currentSegments[0];
    const secondSegment = currentSegments[1];

    // Identifikasi segment autentikasi publik (login user & login admin)
    const isUserLogin = firstSegment === "login";
    const isAdminLogin = firstSegment === "admin" && secondSegment === "login";
    const inPublicAuthGroup = isUserLogin || isAdminLogin;

    // Evaluasi status autentikasi user
    const isAuthenticated = Boolean(session && user);

    // Tentukan route tujuan utama berdasarkan peran pengguna
    const isAdmin =
      user?.email === "admin@carefam.test" ||
      user?.user_metadata?.role === "admin";
    const homeRoute = isAdmin ? "/admin/dashboard" : "/dashboard";

    // 2. KONDISI: Belum login (Guest / Sesi kedaluwarsa / Setelah Logout)
    if (!isAuthenticated) {
      // Jika pengguna berada di root ('/' atau 'index') atau rute privat manapun,
      // arahkan secara konsisten ke Halaman Login User ('/login')
      if (!inPublicAuthGroup) {
        router.replace("/login");
      }
      return;
    }

    // 3. KONDISI: Sudah login (Authenticated)
    // Jika masih berada di rute login publik (login atau admin/login) atau di root ('/' atau 'index'):
    if (
      inPublicAuthGroup ||
      firstSegment === undefined ||
      firstSegment === "index"
    ) {
      router.replace(homeRoute);
      return;
    }

    // 4. KONDISI: Proteksi Peran
    // Jika pengguna biasa mencoba mengakses area rute '/admin/*'
    if (!isAdmin && firstSegment === "admin") {
      router.replace("/dashboard");
      return;
    }
  }, [session, user, isLoading, segments, router]);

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
        <Stack.Screen name="dashboard" options={{ title: "Dashboard" }} />
        <Stack.Screen
          name="hospital-finder"
          options={{ title: "Hospital Finder" }}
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
          name="push-notifications"
          options={{ title: "Push Notification" }}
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

        {/* Rute Admin (Modul 1 & User Management) */}
        <Stack.Screen name="admin/login" options={{ title: "Masuk Admin" }} />
        <Stack.Screen
          name="admin/dashboard"
          options={{ title: "Panel Admin" }}
        />
        <Stack.Screen
          name="admin/users"
          options={{ title: "User Management" }}
        />
      </Stack>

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
