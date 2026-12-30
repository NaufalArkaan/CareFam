import type { Session, User } from "@supabase/supabase-js";
import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { supabase } from "../lib/supabase";
import {
  fetchUserRoleFromProfile,
  isPasswordRecoveryInProgress,
  isRegistrationInProgress,
  setPasswordRecoveryInProgress,
} from "../services/authService";
import { deactivateCurrentDevicePushTokenAsync } from "../services/pushNotificationService";
import type { UserRole } from "../types";

/**
 * Kontrak tipe untuk AuthContext.
 * Mengelola status autentikasi global dan peran otoritatif dari `public.profiles`.
 */
export interface AuthContextType {
  /** Session aktif Supabase atau null jika pengguna belum login */
  session: Session | null;
  /** Objek user Supabase yang terotentikasi atau null */
  user: User | null;
  /** Peran otoritatif dari tabel public.profiles ('user' | 'admin' | null) */
  role: UserRole | null;
  /** Bernilai true HANYA bila public.profiles.role === 'admin' */
  isAdmin: boolean;
  /** Bernilai true ketika aplikasi sedang berada dalam sesi pemulihan kata sandi (PASSWORD_RECOVERY) */
  isPasswordRecovery: boolean;
  /** Status pemulihan sesi awal (rehydration) atau pemuatan peran profil */
  isLoading: boolean;
  /** Mengatur mode pemulihan kata sandi secara eksplisit agar Auth Guard tidak mengalihkan ke Dashboard */
  setPasswordRecoveryMode: (active: boolean) => void;
  /** Fungsi resmi untuk mengakhiri sesi dan membersihkan state auth seketika */
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() =>
    isPasswordRecoveryInProgress()
  );
  const [isSessionLoading, setIsSessionLoading] = useState<boolean>(true);
  const [isRoleLoading, setIsRoleLoading] = useState<boolean>(false);

  const roleRequestIdRef = useRef<number>(0);

  const setPasswordRecoveryMode = useCallback((active: boolean) => {
    setPasswordRecoveryInProgress(active);
    setIsPasswordRecovery(active);
  }, []);

  useEffect(() => {
    let isMounted = true;

    const applySessionAndResolveRole = async (
      currentSession: Session | null
    ) => {
      if (!isMounted) return;

      setSession(currentSession);
      const nextUser = currentSession?.user ?? null;
      setUser(nextUser);

      const reqId = roleRequestIdRef.current + 1;
      roleRequestIdRef.current = reqId;

      if (!nextUser) {
        setRole(null);
        setIsRoleLoading(false);
        setIsSessionLoading(false);
        return;
      }

      setIsRoleLoading(true);
      const resolvedRole = await fetchUserRoleFromProfile(nextUser.id);
      if (isMounted && roleRequestIdRef.current === reqId) {
        setRole(resolvedRole);
        setIsRoleLoading(false);
        setIsSessionLoading(false);
      }
    };

    const rehydrateSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();

        if (error) {
          console.error(
            "[AuthContext] Gagal memulihkan sesi awal:",
            error.message
          );
        }

        await applySessionAndResolveRole(data.session ?? null);
      } catch (err: unknown) {
        if (err instanceof Error) {
          console.error(
            "[AuthContext] Kesalahan tak terduga saat rehidrasi sesi:",
            err.message
          );
        }
        if (isMounted) {
          setRole(null);
          setIsRoleLoading(false);
          setIsSessionLoading(false);
        }
      }
    };

    void rehydrateSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, currentSession) => {
      if (!isMounted) return;

      // Cegah sesi otomatis dari proses registrasi baru agar pengguna tidak langsung masuk ke Dashboard
      if (
        isRegistrationInProgress() &&
        (event === "SIGNED_IN" || event === "USER_UPDATED")
      ) {
        return;
      }

      switch (event) {
        case "PASSWORD_RECOVERY":
          setPasswordRecoveryInProgress(true);
          setIsPasswordRecovery(true);
          void applySessionAndResolveRole(currentSession);
          break;

        case "SIGNED_OUT":
          roleRequestIdRef.current += 1;
          setPasswordRecoveryInProgress(false);
          setIsPasswordRecovery(false);
          setSession(null);
          setUser(null);
          setRole(null);
          setIsRoleLoading(false);
          setIsSessionLoading(false);
          break;

        default:
          if (isPasswordRecoveryInProgress()) {
            setIsPasswordRecovery(true);
          }
          void applySessionAndResolveRole(currentSession);
          break;
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    try {
      await Promise.race([
        deactivateCurrentDevicePushTokenAsync(),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    } catch {
      // Abaikan bila offline
    }

    roleRequestIdRef.current += 1;
    setPasswordRecoveryInProgress(false);
    setIsPasswordRecovery(false);
    setSession(null);
    setUser(null);
    setRole(null);
    setIsRoleLoading(false);

    try {
      await supabase.auth.signOut();
    } catch {
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch {
        // Silent fallback
      }
    }
  };

  const isLoading = isSessionLoading || isRoleLoading;
  const isAdmin = Boolean(session && user && role === "admin");

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        role,
        isAdmin,
        isPasswordRecovery,
        isLoading,
        setPasswordRecoveryMode,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
