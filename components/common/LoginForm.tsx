// RUBRIK: Modul 4 — Secure Token Storage & Supabase Auth Flow (Naufal)

import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { Href, useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  fetchUserRoleFromProfile,
  signInUser,
  signUpUser,
} from "../../services/authService";
import { loginStyles as styles } from "../../styles/login.styles";
import { UserRole } from "../../types";
import { getLoginContent } from "../../utils/login";
import { getHomeRoute } from "../../utils/roleRoute";
import { Header } from "./Header";
import { PrimaryButton } from "./PrimaryButton";

// RUBRIK: Type & Array of Objects
export interface LoginFormProps {
  role?: UserRole;
}

export const LoginForm: React.FC<LoginFormProps> = ({ role = "user" }) => {
  const router = useRouter();
  const params = useLocalSearchParams<{ reset?: string }>();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  const isWideScreen = windowWidth >= 520;
  const content = getLoginContent(role);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [callsign, setCallsign] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (params.reset === "success") {
      setIsRegistering(false);
      setErrorMessage(null);
      setSuccessMessage(
        "Kata sandi berhasil diperbarui. Silakan masuk menggunakan kata sandi baru Anda."
      );
    }
  }, [params.reset]);

  const handleOpenForgotPassword = () => {
    const cleanEmail = email.trim();
    router.push({
      pathname: "/forgot-password",
      params: cleanEmail ? { email: cleanEmail } : {},
    });
  };

  /**
   * Handler Submit Autentikasi (Sign In / Sign Up)
   * Mengarahkan pengguna secara otomatis berdasarkan role otoritatif di tabel `public.profiles`.
   */
  const handleSubmit = async () => {
    if (isLoading) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanEmail = email.trim();

    if (!cleanEmail) {
      setErrorMessage("Silakan masukkan alamat email.");
      return;
    }

    if (!cleanEmail.includes("@") || !cleanEmail.includes(".")) {
      setErrorMessage("Format email tidak valid (contoh: nama@email.com).");
      return;
    }

    if (!password) {
      setErrorMessage("Silakan masukkan kata sandi.");
      return;
    }

    if (password.length < 6) {
      setErrorMessage("Kata sandi minimal 6 karakter.");
      return;
    }

    if (isRegistering && !callsign.trim()) {
      setErrorMessage("Silakan masukkan nama panggilan Anda.");
      return;
    }

    setIsLoading(true);

    try {
      if (isRegistering) {
        const data = await signUpUser({
          email: cleanEmail,
          password,
          callsign,
        });

        const successMsg = data.session
          ? "Akun berhasil dibuat! Silakan masuk menggunakan email dan kata sandi Anda."
          : "Akun berhasil dibuat! Silakan periksa email Anda jika diperlukan konfirmasi, lalu masuk.";

        setSuccessMessage(successMsg);
        setIsRegistering(false);
        setPassword("");
        setCallsign("");

        if (Platform.OS !== "web") {
          Alert.alert("Registrasi Berhasil", successMsg);
        }
      } else {
        const authData = await signInUser({
          email: cleanEmail,
          password,
        });

        const userId = authData.user?.id ?? "";
        const resolvedRole = await fetchUserRoleFromProfile(userId);
        const targetRoute = getHomeRoute(resolvedRole);

        router.replace(targetRoute as Href);
      }
    } catch (err: unknown) {
      let message = "Terjadi kesalahan saat memproses permintaan.";
      if (err instanceof Error) {
        const errLower = err.message.toLowerCase();
        if (errLower.includes("invalid login credentials")) {
          message = "Email atau kata sandi salah. Silakan periksa kembali.";
        } else if (errLower.includes("user already registered")) {
          message = "Email sudah terdaftar. Silakan pilih tab Masuk.";
        } else if (errLower.includes("network request failed")) {
          message =
            "Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.";
        } else {
          message = "Gagal memproses autentikasi. Silakan coba kembali.";
        }
      }
      setErrorMessage(message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <View style={styles.safeArea}>
      <LinearGradient
        colors={["#EFF6FF", "#F8FAFC", "#FFFFFF"]}
        locations={[0, 0.35, 1]}
        style={styles.gradientContainer}
      >
        <KeyboardAvoidingView
          style={styles.keyboardView}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              isWideScreen && styles.scrollContentWide,
              {
                paddingTop: Math.max(insets.top + 8, 20),
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View
              style={[
                styles.contentWrapper,
                isWideScreen && styles.contentWrapperWide,
              ]}
            >
              {/* Header & Ilustrasi CareFam */}
              <Header title="" subtitle="" backgroundColor="transparent">
                <View style={styles.heroRow}>
                  <View style={styles.heroLeft}>
                    <View style={styles.heartDecoration} pointerEvents="none">
                      <Ionicons name="heart" size={160} color="#BFDBFE" />
                    </View>
                    <Image
                      source={require("../../assets/images/docter.png")}
                      style={styles.doctorImage}
                      resizeMode="contain"
                    />
                  </View>

                  <View style={styles.heroRight}>
                    <View style={styles.brandRow}>
                      <View style={styles.brandIconWrapper}>
                        <Ionicons name="heart" size={18} color="#2563EB" />
                      </View>
                      <Text style={styles.brandTitle}>CareFam</Text>
                    </View>

                    <Text
                      style={styles.welcomeHeading}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                    >
                      Selamat datang <Text style={styles.waveHand}>👋</Text>
                    </Text>

                    <Text style={styles.welcomeSubtitle}>
                      {isRegistering
                        ? "Daftarkan akun Anda untuk mulai memantau kesehatan keluarga."
                        : "Kelola kesehatan keluarga dengan lebih mudah."}
                    </Text>
                  </View>
                </View>
              </Header>

              {/* Form Card */}
              <View style={styles.card}>
                {/* Toggle Mode: Masuk vs Daftar Akun */}
                <View style={styles.modeToggleContainer}>
                  <Pressable
                    accessibilityRole="tab"
                    accessibilityState={{ selected: !isRegistering }}
                    accessibilityLabel="Tab Masuk"
                    disabled={isLoading}
                    style={[
                      styles.modeToggleTab,
                      !isRegistering && styles.modeToggleActiveTab,
                    ]}
                    onPress={() => {
                      setIsRegistering(false);
                      setErrorMessage(null);
                      setSuccessMessage(null);
                    }}
                  >
                    <Text
                      style={[
                        styles.modeToggleText,
                        !isRegistering && styles.modeToggleActiveText,
                      ]}
                    >
                      Masuk
                    </Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isRegistering }}
                    accessibilityLabel="Tab Daftar Akun"
                    disabled={isLoading}
                    style={[
                      styles.modeToggleTab,
                      isRegistering && styles.modeToggleActiveTab,
                    ]}
                    onPress={() => {
                      setIsRegistering(true);
                      setErrorMessage(null);
                      setSuccessMessage(null);
                    }}
                  >
                    <Text
                      style={[
                        styles.modeToggleText,
                        isRegistering && styles.modeToggleActiveText,
                      ]}
                    >
                      Daftar Akun
                    </Text>
                  </Pressable>
                </View>

                {/* Error Message Box */}
                {errorMessage ? (
                  <View style={styles.errorBox}>
                    <Ionicons
                      name="alert-circle"
                      size={18}
                      color="#EF4444"
                      style={styles.alertIcon}
                    />
                    <Text style={styles.errorText}>{errorMessage}</Text>
                  </View>
                ) : null}

                {/* Success Message Box */}
                {successMessage ? (
                  <View style={styles.successBox}>
                    <Ionicons
                      name="checkmark-circle"
                      size={18}
                      color="#10B981"
                      style={styles.alertIcon}
                    />
                    <Text style={styles.successText}>{successMessage}</Text>
                  </View>
                ) : null}

                {/* Field Nama Panggilan (Hanya saat Registrasi) */}
                {isRegistering ? (
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>
                      Nama Panggilan <Text style={styles.requiredStar}>*</Text>
                    </Text>
                    <View style={styles.inputWrapper}>
                      <Ionicons
                        name="person-outline"
                        size={20}
                        color="#94A3B8"
                        style={styles.inputIcon}
                      />
                      <TextInput
                        style={styles.textInput}
                        placeholder="Contoh: Ayah Budi atau Ibu Siti"
                        placeholderTextColor="#94A3B8"
                        value={callsign}
                        onChangeText={setCallsign}
                        autoCapitalize="words"
                        editable={!isLoading}
                      />
                    </View>
                  </View>
                ) : null}

                {/* Field Email */}
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>
                    Alamat Email <Text style={styles.requiredStar}>*</Text>
                  </Text>
                  <View style={styles.inputWrapper}>
                    <Ionicons
                      name="mail-outline"
                      size={20}
                      color="#94A3B8"
                      style={styles.inputIcon}
                    />
                    <TextInput
                      style={styles.textInput}
                      placeholder="nama@email.com"
                      placeholderTextColor="#94A3B8"
                      value={email}
                      onChangeText={setEmail}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={!isLoading}
                    />
                  </View>
                </View>

                {/* Field Password */}
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>
                    Kata Sandi <Text style={styles.requiredStar}>*</Text>
                  </Text>
                  <View style={styles.inputWrapper}>
                    <Ionicons
                      name="lock-closed-outline"
                      size={20}
                      color="#94A3B8"
                      style={styles.inputIcon}
                    />
                    <TextInput
                      style={styles.textInput}
                      placeholder="Minimal 6 karakter"
                      placeholderTextColor="#94A3B8"
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry={!showPassword}
                      editable={!isLoading}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        showPassword
                          ? "Sembunyikan kata sandi"
                          : "Tampilkan kata sandi"
                      }
                      onPress={() => setShowPassword(!showPassword)}
                      style={styles.eyeIcon}
                    >
                      <Ionicons
                        name={showPassword ? "eye-off-outline" : "eye-outline"}
                        size={20}
                        color="#94A3B8"
                      />
                    </Pressable>
                  </View>
                </View>

                {/* Opsi Tambahan: Ingat Saya & Lupa Sandi */}
                {!isRegistering ? (
                  <View style={styles.optionsRow}>
                    <View style={styles.rememberMeContainer}>
                      <Ionicons name="checkbox" size={18} color="#2563EB" />
                      <Text style={styles.rememberMeText}>Ingat saya</Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Lupa kata sandi"
                      onPress={handleOpenForgotPassword}
                    >
                      <Text style={styles.forgotText}>Lupa sandi?</Text>
                    </Pressable>
                  </View>
                ) : null}

                {/* Tombol Submit Utama (Tanpa ikon panah) */}
                <View style={styles.buttonContainer}>
                  <PrimaryButton
                    label={
                      isLoading
                        ? "Memproses..."
                        : isRegistering
                          ? "Daftar Sekarang"
                          : content.buttonLabel
                    }
                    color={content.accentColor}
                    disabled={isLoading}
                    onPress={handleSubmit}
                    style={[
                      styles.primaryButton,
                      isLoading && styles.buttonDisabled,
                    ]}
                  />
                  {isLoading ? (
                    <View style={styles.loadingRow}>
                      <ActivityIndicator
                        size="small"
                        color={content.accentColor}
                      />
                    </View>
                  ) : null}
                </View>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </LinearGradient>
    </View>
  );
};
