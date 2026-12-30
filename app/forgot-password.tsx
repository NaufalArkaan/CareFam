import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PrimaryButton } from "../components/common/PrimaryButton";
import { requestPasswordResetEmail } from "../services/authService";
import { loginStyles as sharedStyles } from "../styles/login.styles";
import {
  isValidEmailAddress,
  PASSWORD_RESET_COOLDOWN_SECONDS,
} from "../utils/passwordRecovery";

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const params = useLocalSearchParams<{ email?: string }>();

  const isWideScreen = windowWidth >= 520;
  const initialEmail = typeof params.email === "string" ? params.email.trim() : "";

  const [email, setEmail] = useState(initialEmail);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialEmail && !email) {
      setEmail(initialEmail);
    }
  }, [initialEmail]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;

    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  const handleBackToLogin = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace("/login");
  };

  const handleSendResetLink = async () => {
    if (isSubmitting || cooldownSeconds > 0) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMessage("Silakan masukkan alamat email akun Anda.");
      return;
    }

    if (!isValidEmailAddress(cleanEmail)) {
      setErrorMessage("Format email tidak valid (contoh: nama@email.com).");
      return;
    }

    setIsSubmitting(true);

    try {
      const result = await requestPasswordResetEmail(cleanEmail);
      setSuccessMessage(result.message);
      setCooldownSeconds(PASSWORD_RESET_COOLDOWN_SECONDS);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Gagal mengirim tautan reset kata sandi. Silakan coba lagi.";
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isActionDisabled = isSubmitting || cooldownSeconds > 0;
  const buttonLabel = isSubmitting
    ? "Mengirim..."
    : cooldownSeconds > 0
      ? `Kirim Ulang (${cooldownSeconds} dtk)`
      : "Kirim Link Reset";

  return (
    <View style={sharedStyles.safeArea}>
      <LinearGradient
        colors={["#EFF6FF", "#F8FAFC", "#FFFFFF"]}
        locations={[0, 0.38, 1]}
        style={sharedStyles.gradientContainer}
      >
        <KeyboardAvoidingView
          style={sharedStyles.keyboardView}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView
            contentContainerStyle={[
              sharedStyles.scrollContent,
              isWideScreen && sharedStyles.scrollContentWide,
              {
                paddingTop: Math.max(insets.top + 12, 24),
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View
              style={[
                sharedStyles.contentWrapper,
                isWideScreen && sharedStyles.contentWrapperWide,
              ]}
            >
              {/* Bar Navigasi Kembali */}
              <View style={styles.topNavRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kembali ke halaman masuk"
                  onPress={handleBackToLogin}
                  style={styles.backButton}
                >
                  <Ionicons name="chevron-back" size={20} color="#1E3A8A" />
                  <Text style={styles.backButtonText}>Kembali ke Masuk</Text>
                </Pressable>
              </View>

              {/* Header Ringkas */}
              <View style={styles.heroHeader}>
                <View style={styles.iconCircle}>
                  <Ionicons name="key-outline" size={28} color="#2563EB" />
                </View>
                <Text style={styles.title}>Lupa Kata Sandi?</Text>
                <Text style={styles.subtitle}>
                  Masukkan alamat email yang terdaftar pada akun CareFam Anda.
                  Kami akan mengirimkan tautan untuk mengatur kata sandi baru.
                </Text>
              </View>

              {/* Form Card */}
              <View style={[sharedStyles.card, styles.cardOverride]}>
                {errorMessage ? (
                  <View style={sharedStyles.errorBox}>
                    <Ionicons
                      name="alert-circle"
                      size={18}
                      color="#EF4444"
                      style={sharedStyles.alertIcon}
                    />
                    <Text style={sharedStyles.errorText}>{errorMessage}</Text>
                  </View>
                ) : null}

                {successMessage ? (
                  <View style={sharedStyles.successBox}>
                    <Ionicons
                      name="checkmark-circle"
                      size={18}
                      color="#10B981"
                      style={sharedStyles.alertIcon}
                    />
                    <Text style={sharedStyles.successText}>
                      {successMessage}
                    </Text>
                  </View>
                ) : null}

                <View style={sharedStyles.inputGroup}>
                  <Text style={sharedStyles.inputLabel}>
                    Alamat Email <Text style={sharedStyles.requiredStar}>*</Text>
                  </Text>
                  <View style={sharedStyles.inputWrapper}>
                    <Ionicons
                      name="mail-outline"
                      size={20}
                      color="#94A3B8"
                      style={sharedStyles.inputIcon}
                    />
                    <TextInput
                      style={sharedStyles.textInput}
                      placeholder="nama@email.com"
                      placeholderTextColor="#94A3B8"
                      value={email}
                      onChangeText={(val) => {
                        setEmail(val);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="send"
                      onSubmitEditing={handleSendResetLink}
                      editable={!isSubmitting}
                    />
                  </View>
                </View>

                <View style={sharedStyles.buttonContainer}>
                  <PrimaryButton
                    label={buttonLabel}
                    color="#2563EB"
                    disabled={isActionDisabled}
                    onPress={handleSendResetLink}
                    style={[
                      sharedStyles.primaryButton,
                      isActionDisabled && sharedStyles.buttonDisabled,
                    ]}
                  />
                  {isSubmitting ? (
                    <View style={sharedStyles.loadingRow}>
                      <ActivityIndicator size="small" color="#2563EB" />
                    </View>
                  ) : null}
                </View>

                {successMessage ? (
                  <View style={styles.hintBox}>
                    <Ionicons
                      name="information-circle-outline"
                      size={18}
                      color="#3878B8"
                      style={styles.hintIcon}
                    />
                    <Text style={styles.hintText}>
                      Buka tautan dari email di perangkat yang sama untuk
                      langsung melanjutkan proses pengaturan kata sandi baru.
                    </Text>
                  </View>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kembali ke halaman masuk"
                  onPress={handleBackToLogin}
                  style={styles.footerLink}
                >
                  <Text style={styles.footerLinkText}>
                    Sudah ingat kata sandi?{" "}
                    <Text style={styles.footerLinkHighlight}>Masuk</Text>
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  topNavRow: {
    paddingHorizontal: 16,
    marginBottom: 16,
    alignItems: "flex-start",
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.85)",
    borderWidth: 1,
    borderColor: "#DBEAFE",
  },
  backButtonText: {
    marginLeft: 4,
    fontSize: 13.5,
    fontWeight: "600",
    color: "#1E3A8A",
  },
  heroHeader: {
    alignItems: "center",
    paddingHorizontal: 24,
    marginBottom: 22,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "#DBEAFE",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  title: {
    fontSize: 22,
    fontWeight: "800",
    color: "#0F172A",
    textAlign: "center",
    letterSpacing: -0.3,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 13.5,
    lineHeight: 20,
    color: "#64748B",
    textAlign: "center",
    maxWidth: 360,
  },
  cardOverride: {
    marginTop: 0,
  },
  hintBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 14,
  },
  hintIcon: {
    marginRight: 8,
    marginTop: 1,
  },
  hintText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: "#475569",
  },
  footerLink: {
    marginTop: 18,
    alignItems: "center",
    paddingVertical: 6,
  },
  footerLinkText: {
    fontSize: 13,
    color: "#64748B",
  },
  footerLinkHighlight: {
    color: "#2563EB",
    fontWeight: "700",
  },
});
