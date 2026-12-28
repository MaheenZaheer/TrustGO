import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { router } from "expo-router";
import { supabase } from "../lib/supabase";
import { api } from "../lib/api";

export default function Index() {
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session) { if (alive) router.replace("/login"); return; }
        const result = await api<{ profile: { role: string } }>("/api/auth/me");
        if (!alive) return;
        if (result.profile.role !== "passenger") { await supabase.auth.signOut(); router.replace("/login"); return; }
        router.replace("/home");
      } catch { if (alive) router.replace("/login"); }
    })();
    return () => { alive = false; };
  }, []);
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color="#1B554B" size="large" /></View>;
}
