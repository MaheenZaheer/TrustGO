import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../lib/api";
import { supabase } from "../lib/supabase";

type Profile = { full_name: string; email: string; phone: string; gender: string | null };
export default function Profile() {
  const [profile, setProfile] = useState<Profile | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { void api<{ profile: Profile }>("/api/passenger/profile").then((r) => setProfile(r.profile)).catch((e) => Alert.alert("Profile unavailable", e.message)); }, []);
  async function saveGender(gender: "female" | "male") { setBusy(true); try { await api("/api/passenger/profile", { method: "PUT", body: JSON.stringify({ gender }) }); setProfile((p) => p ? { ...p, gender } : p); Alert.alert("Saved", "Your passenger preference was updated."); } catch (e) { Alert.alert("Could not save", e instanceof Error ? e.message : "Try again."); } finally { setBusy(false); } }
  async function logout() { await supabase.auth.signOut(); router.replace("/login"); }
  return <ScrollView contentContainerStyle={styles.page}><Pressable onPress={() => router.back()}><Text style={styles.back}>‹  Home</Text></Pressable><Text style={styles.title}>Your profile</Text><Text style={styles.sub}>These details are from your shared TrustGO profile.</Text>
    <View style={styles.card}><Text style={styles.label}>FULL NAME</Text><Text style={styles.value}>{profile?.full_name ?? "Loading…"}</Text><Text style={styles.label}>EMAIL</Text><Text style={styles.value}>{profile?.email ?? "—"}</Text><Text style={styles.label}>PHONE</Text><Text style={styles.value}>{profile?.phone || "Not provided"}</Text></View>
    <Text style={styles.heading}>Passenger gender</Text><Text style={styles.sub}>Used by existing backend matching rules, including the Women Driver category.</Text><View style={styles.row}><Pressable disabled={busy} style={[styles.option, profile?.gender === "female" && styles.selected]} onPress={() => saveGender("female")}><Text style={styles.optionText}>Female</Text></Pressable><Pressable disabled={busy} style={[styles.option, profile?.gender === "male" && styles.selected]} onPress={() => saveGender("male")}><Text style={styles.optionText}>Male</Text></Pressable></View>
    <Pressable style={styles.logout} onPress={logout}><Text style={styles.logoutText}>Sign out</Text></Pressable>
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 22, paddingTop: 54, gap: 14 }, back: { color: "#1B554B", fontWeight: "800" }, title: { color: "#1D2B24", fontSize: 30, fontWeight: "800" }, sub: { color: "#6F7C75", lineHeight: 19 }, card: { backgroundColor: "white", borderColor: "#DFE8E2", borderWidth: 1, borderRadius: 18, padding: 18, gap: 6 }, label: { color: "#6F8B7F", fontSize: 10, fontWeight: "800", letterSpacing: 1, marginTop: 8 }, value: { color: "#24362D", fontSize: 16, fontWeight: "700" }, heading: { color: "#20332B", fontWeight: "800", fontSize: 18, marginTop: 10 }, row: { flexDirection: "row", gap: 10 }, option: { flex: 1, padding: 15, borderRadius: 13, backgroundColor: "white", borderWidth: 1, borderColor: "#D9E4DE", alignItems: "center" }, selected: { backgroundColor: "#E8F3EE", borderColor: "#1B554B" }, optionText: { color: "#1B554B", fontWeight: "800" }, logout: { borderRadius: 13, padding: 15, backgroundColor: "#F7E8E7", alignItems: "center", marginTop: 14 }, logoutText: { color: "#9D3933", fontWeight: "800" } });
