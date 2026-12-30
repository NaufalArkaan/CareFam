import { Ionicons } from "@expo/vector-icons";
import * as Linking from "expo-linking";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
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
import { useAuth } from "../context/AuthContext";
import {
  cancelPasswordRecoverySession,
  completePasswordReset,
  consumePendingRecoveryUrl,
  establishPasswordRecoverySessionFromUrl,
} from "../services/authService";
import { loginStyles as sharedStyles } from "../styles/login.styles";
import {
  parseRecoveryParamsFromUrl,
  validateNewPasswordInput,
} from "../utils/passwordRecovery";

type ResetPhase = "verifying" | "ready" | "invalid" | "success";

export default function ResetPasswordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { session, isPasswordRecovery, setPasswordRecoveryMode } = useAuth();
  const incomingUrl = Linking.useURL();

  const isWideScreen = windowWidth >= 520;

  const [phase, setPhase] = useState<ResetPhase>("verifying");
  const [invalidReason, setInvalidReason] = useState<string>(
    "Tautan atur ulang kata sandi tidak valid atau sudah kedaluwarsa."
  );
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const processedUrlRef = useRef<string | null>(null);
  const phaseRef = useRef<ResetPhase>("verifying");
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updatePhase = (next: ResetPhase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let isMounted = true;

    const verifyRecoveryLink = async () => {
      if (phaseRef.current === "success") {
        return;
      }

      const pendingUrl = consumePendingRecoveryUrl();
      let candidateUrl: string | null = pendingUrl || incomingUrl || null;

      if (!candidateUrl && Platform.OS === "web" && typeof window !== "undefined") {
        candidateUrl = window.location.href;
      }

      if (!candidateUrl && Platform.OS !== "web") {
        try {
          candidateUrl = await Linking.getInitialURL();
        } catch {
          candidateUrl = null;
        }
      }

      // Bersihkan token/code dari address bar Web segera setelah dibaca
      if (
        Platform.OS === "web" &&
        typeof window !== "undefined" &&
        (window.location.hash || window.location.search)
      ) {
        const parsedWeb = parseRecoveryParamsFromUrl(window.location.href);
        if (parsedWeb.hasRecoveryPayload || parsedWeb.error || parsedWeb.errorCode) {
          window.history.replaceState(
            {},
            document.title,
            window.location.pathname
          );
        }
      }

      if (candidateUrl && candidateUrl !== processedUrlRef.current) {
        const parsed = parseRecoveryParamsFromUrl(candidateUrl);

        if (parsed.hasRecoveryPayload || parsed.error || parsed.errorCode) {
          processedUrlRef.current = candidateUrl;
          setPasswordRecoveryMode(true);
          updatePhase("verifying");

          const result =
            await establishPasswordRecoverySessionFromUrl(candidateUrl);

          if (!isMounted) return;

          if (result.ok) {
            updatePhase("ready");
            return;
          }

          setPasswordRecoveryMode(false);
          setInvalidReason(
            result.message ??
              "Tautan atur ulang kata sandi tidak valid atau sudah kedaluwarsa."
          );
          updatePhase("invalid");
          return;
        }
      }

      if (!isMounted) return;

      // Jika sesi recovery sudah aktif (misal dari event PASSWORD_RECOVERY)
      if (isPasswordRecovery && session) {
        updatePhase("ready");
        return;
      }

      if (phaseRef.current === "verifying") {
        setInvalidReason(
          "Tautan atur ulang kata sandi tidak ditemukan atau sudah kedaluwarsa. Silakan minta link reset baru melalui halaman Lupa Sandi."
        );
        updatePhase("invalid");
      }
    };

    void verifyRecoveryLink();

    return () => {
      isMounted = false;
    };
  }, [incomingUrl, isPasswordRecovery, session, setPasswordRecoveryMode]);

  const handleSaveNewPassword = async () => {
    if (isSubmitting || phase !== "ready") return;

    setFormError(null);

    const validationError = validateNewPasswordInput(
      newPassword,
      confirmPassword
    );
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);

    try {
      await completePasswordReset(newPassword);
      setPasswordRecoveryMode(false);
      setNewPassword("");
      setConfirmPassword("");
      updatePhase("success");

      redirectTimerRef.current = setTimeout(() => {
        router.replace({
          pathname: "/login",
          params: { reset: "success" },
        });
      }, 1600);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Gagal menyimpan kata sandi baru. Silakan coba lagi.";
      setFormError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelAndReturnToLogin = async () => {
    if (isSubmitting) return;
    if (isPasswordRecovery || session) {
      await cancelPasswordRecoverySession();
      setPasswordRecoveryMode(false);
    }
    router.replace("/login");
  };

  const handleRequestNewLink = async () => {
    if (isPasswordRecovery || session) {
      await cancelPasswordRecoverySession();
      setPasswordRecoveryMode(false);
    }
    router.replace("/forgot-password");
  };

  const hasMinLength = newPassword.length >= 6;
  const passwordsMatch =
    Boolean(newPassword) &&
    Boolean(confirmPassword) &&
    newPassword === confirmPassword;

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
                paddingTop: Math.max(insets.top + 24, 36),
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
              {/* Header */}
              <View style={styles.heroHeader}>
                <View
                  style={[
                    styles.iconCircle,
                    phase === "invalid" && styles.iconCircleError,
                    phase === "success" && styles.iconCircleSuccess,
                  ]}
                >
                  <Ionicons
                    name={
                      phase === "invalid"
                        ? "alert-circle-outline"
                        : phase === "success"
                          ? "checkmark-circle-outline"
                          : "shield-checkmark-outline"
                    }
                    size={30}
                    color={
                      phase === "invalid"
                        ? "#DC2626"
                        : phase === "success"
                          ? "#16A34A"
                          : "#2563EB"
                    }
                  />
                </View>

                <Text style={styles.title}>
                  {phase === "verifying"
                    ? "Memverifikasi Tautan..."
                    : phase === "invalid"
                      ? "Tautan Tidak Valid"
                      : phase === "success"
                        ? "Kata Sandi Diperbarui"
                        : "Buat Kata Sandi Baru"}
                </Text>

                <Text style={styles.subtitle}>
                  {phase === "verifying"
                    ? "Mohon tunggu sebentar sementara kami memverifikasi tautan pemulihan akun Anda."
                    : phase === "invalid"
                      ? "Tautan pemulihan tidak dapat digunakan untuk mengatur ulang kata sandi."
                      : phase === "success"
                        ? "Kata sandi akun CareFam Anda berhasil diperbarui. Anda akan diarahkan ke halaman masuk."
                        : "Masukkan kata sandi baru yang kuat untuk menjaga keamanan akun keluarga Anda."}
                </Text>
              </View>

              {/* Card Konten */}
              <View style={[sharedStyles.card, styles.cardOverride]}>
                {phase === "verifying" ? (
                  <View style={styles.centerStateBox}>
                    <ActivityIndicator size="large" color="#2563EB" />
                    <Text style={styles.centerStateText}>
                      Memeriksa keabsahan tautan pemulihan...
                    </Text>
                  </View>
                ) : null}

                {phase === "invalid" ? (
                  <View>
                    <View style={sharedStyles.errorBox}>
                      <Ionicons
                        name="alert-circle"
                        size={18}
                        color="#EF4444"
                        style={sharedStyles.alertIcon}
                      />
                      <Text style={sharedStyles.errorText}>
                        {invalidReason}
                      </Text>
                    </View>

                    <PrimaryButton
                      label="Minta Link Reset Baru"
                      color="#2563EB"
                      onPress={handleRequestNewLink}
                      style={sharedStyles.primaryButton}
                    />

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Kembali ke halaman masuk"
                      onPress={handleCancelAndReturnToLogin}
                      style={styles.secondaryActionButton}
                    >
                      <Text style={styles.secondaryActionText}>
                        Kembali ke Halaman Masuk
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {phase === "success" ? (
                  <View>
                    <View style={sharedStyles.successBox}>
                      <Ionicons
                        name="checkmark-circle"
                        size={18}
                        color="#10B981"
                        style={sharedStyles.alertIcon}
                      />
                      <Text style={sharedStyles.successText}>
                        Kata sandi baru Anda telah tersimpan. Silakan masuk
                        kembali menggunakan kata sandi baru.
                      </Text>
                    </View>

                    <PrimaryButton
                      label="Masuk Sekarang"
                      color="#2563EB"
                      onPress={() =>
                        router.replace({
                          pathname: "/login",
                          params: { reset: "success" },
                        })
                      }
                      style={sharedStyles.primaryButton}
                    />
                  </View>
                ) : null}

                {phase === "ready" ? (
                  <View>
                    {formError ? (
                      <View style={sharedStyles.errorBox}>
                        <Ionicons
                          name="alert-circle"
                          size={18}
                          color="#EF4444"
                          style={sharedStyles.alertIcon}
                        />
                        <Text style={sharedStyles.errorText}>{formError}</Text>
                      </View>
                    ) : null}

                    {/* Input Kata Sandi Baru */}
                    <View style={sharedStyles.inputGroup}>
                      <Text style={sharedStyles.inputLabel}>
                        Kata Sandi Baru{" "}
                        <Text style={sharedStyles.requiredStar}>*</Text>
                      </Text>
                      <View style={sharedStyles.inputWrapper}>
                        <Ionicons
                          name="lock-closed-outline"
                          size={20}
                          color="#94A3B8"
                          style={sharedStyles.inputIcon}
                        />
                        <TextInput
                          style={sharedStyles.textInput}
                          placeholder="Minimal 6 karakter"
                          placeholderTextColor="#94A3B8"
                          value={newPassword}
                          onChangeText={(val) => {
                            setNewPassword(val);
                            if (formError) setFormError(null);
                          }}
                          secureTextEntry={!showNewPassword}
                          autoCapitalize="none"
                          autoCorrect={false}
                          editable={!isSubmitting}
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            showNewPassword
                              ? "Sembunyikan kata sandi baru"
                              : "Tampilkan kata sandi baru"
                          }
                          onPress={() => setShowNewPassword((prev) => !prev)}
                          style={sharedStyles.eyeIcon}
                        >
                          <Ionicons
                            name={
                              showNewPassword
                                ? "eye-off-outline"
                                : "eye-outline"
                            }
                            size={20}
                            color="#94A3B8"
                          />
                        </Pressable>
                      </View>
                    </View>

                    {/* Input Konfirmasi Kata Sandi */}
                    <View style={sharedStyles.inputGroup}>
                      <Text style={sharedStyles.inputLabel}>
                        Konfirmasi Kata Sandi{" "}
                        <Text style={sharedStyles.requiredStar}>*</Text>
                      </Text>
                      <View style={sharedStyles.inputWrapper}>
                        <Ionicons
                          name="lock-closed-outline"
                          size={20}
                          color="#94A3B8"
                          style={sharedStyles.inputIcon}
                        />
                        <TextInput
                          style={sharedStyles.textInput}
                          placeholder="Ulangi kata sandi baru"
                          placeholderTextColor="#94A3B8"
                          value={confirmPassword}
                          onChangeText={(val) => {
                            setConfirmPassword(val);
                            if (formError) setFormError(null);
                          }}
                          secureTextEntry={!showConfirmPassword}
                          autoCapitalize="none"
                          autoCorrect={false}
                          returnKeyType="done"
                          onSubmitEditing={handleSaveNewPassword}
                          editable={!isSubmitting}
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            showConfirmPassword
                              ? "Sembunyikan konfirmasi kata sandi"
                              : "Tampilkan konfirmasi kata sandi"
                          }
                          onPress={() =>
                            setShowConfirmPassword((prev) => !prev)
                          }
                          style={sharedStyles.eyeIcon}
                        >
                          <Ionicons
                            name={
                              showConfirmPassword
                                ? "eye-off-outline"
                                : "eye-outline"
                            }
                            size={20}
                            color="#94A3B8"
                          />
                        </Pressable>
                      </View>
                    </View>

                    {/* Checklist Ringkas */}
                    <View style={styles.checklistBox}>
                      <View style={styles.checklistRow}>
                        <Ionicons
                          name={
                            hasMinLength
                              ? "checkmark-circle"
                              : "ellipse-outline"
                          }
                          size={16}
                          color={hasMinLength ? "#16A34A" : "#94A3B8"}
                        />
                        <Text
                          style={[
                            styles.checklistText,
                            hasMinLength && styles.checklistTextValid,
                          ]}
                        >
                          Minimal 6 karakter
                        </Text>
                      </View>
                      <View style={styles.checklistRow}>
                        <Ionicons
                          name={
                            passwordsMatch
                              ? "checkmark-circle"
                              : "ellipse-outline"
                          }
                          size={16}
                          color={passwordsMatch ? "#16A34A" : "#94A3B8"}
                        />
                        <Text
                          style={[
                            styles.checklistText,
                            passwordsMatch && styles.checklistTextValid,
                          ]}
                        >
                          Konfirmasi kata sandi sesuai
                        </Text>
                      </View>
                    </View>

                    {/* Tombol Simpan */}
                    <View style={sharedStyles.buttonContainer}>
                      <PrimaryButton
                        label={
                          isSubmitting
                            ? "Menyimpan..."
                            : "Simpan Kata Sandi Baru"
                        }
                        color="#2563EB"
                        disabled={isSubmitting}
                        onPress={handleSaveNewPassword}
                        style={[
                          sharedStyles.primaryButton,
                          isSubmitting && sharedStyles.buttonDisabled,
                        ]}
                      />
                      {isSubmitting ? (
                        <View style={sharedStyles.loadingRow}>
                          <ActivityIndicator size="small" color="#2563EB" />
                        </View>
                      ) : null}
                    </View>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Batal dan kembali ke halaman masuk"
                      onPress={handleCancelAndReturnToLogin}
                      disabled={isSubmitting}
                      style={styles.secondaryActionButton}
                    >
                      <Text style={styles.secondaryActionText}>
                        Batal & Kembali ke Masuk
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  heroHeader: {
    alignItems: "center",
    paddingHorizontal: 24,
    marginBottom: 22,
  },
  iconCircle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: "#DBEAFE",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  iconCircleError: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
  },
  iconCircleSuccess: {
    backgroundColor: "#F0FDF4",
    borderColor: "#BBF7D0",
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
  centerStateBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 28,
  },
  centerStateText: {
    marginTop: 14,
    fontSize: 13.5,
    color: "#475569",
    textAlign: "center",
  },
  checklistBox: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
    gap: 6,
  },
  checklistRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  checklistText: {
    marginLeft: 8,
    fontSize: 12.5,
    color: "#64748B",
  },
  checklistTextValid: {
    color: "#15803D",
    fontWeight: "600",
  },
  secondaryActionButton: {
    marginTop: 14,
    alignItems: "center",
    paddingVertical: 10,
  },
  secondaryActionText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: "#475569",
  },
});
