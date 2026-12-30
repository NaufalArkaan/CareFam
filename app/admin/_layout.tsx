import { Redirect, Stack } from "expo-router";
import React from "react";
import { ActivityIndicator, View } from "react-native";
import { useAuth } from "../../context/AuthContext";

/**
 * Guard tingkat direktori untuk seluruh rute `/admin/*`.
 * Mencegah komponen layar admin ter-render sama sekali bagi pengguna belum login
 * atau pengguna biasa (termasuk saat akses langsung melalui URL Web).
 * Otorisasi penuh tetap ditegakkan di database melalui RLS, Trigger, RPC, & Edge Function.
 */
export default function AdminRouteLayout() {
  const { session, user, isAdmin, isPasswordRecovery, isLoading } = useAuth();

  if (isLoading) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#FFFFFF",
        }}
      >
        <ActivityIndicator size="small" color="#2563EB" />
      </View>
    );
  }

  if (isPasswordRecovery) {
    return <Redirect href="/reset-password" />;
  }

  if (!session || !user) {
    return <Redirect href="/login" />;
  }

  if (!isAdmin) {
    return <Redirect href="/dashboard" />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "fade",
      }}
    />
  );
}
