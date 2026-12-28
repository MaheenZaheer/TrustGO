import { useEffect } from "react";
import { Linking } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";

export default function Layout() {
  useEffect(() => {
    const acceptAuthLink = async (url: string) => {
      const hash = url.split("#")[1];
      if (!hash) return;
      const values = new URLSearchParams(hash);
      const access_token = values.get("access_token");
      const refresh_token = values.get("refresh_token");
      if (access_token && refresh_token) {
        await supabase.auth.setSession({ access_token, refresh_token });
      }
    };
    const subscription = Linking.addEventListener("url", ({ url }) => { void acceptAuthLink(url); });
    void Linking.getInitialURL().then((url) => { if (url) return acceptAuthLink(url); });
    return () => subscription.remove();
  }, []);
  return <SafeAreaProvider><StatusBar style="dark" /><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#F5F8F6" } }} /></SafeAreaProvider>;
}
