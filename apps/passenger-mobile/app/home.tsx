import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, Ride } from "../lib/api";
import { supabase } from "../lib/supabase";

type Profile = { full_name: string; email: string };
export default function Home() {
  const [profile, setProfile] = useState<Profile | null>(null); const [rides, setRides] = useState<Ride[]>([]); const [busy, setBusy] = useState(true); const [error, setError] = useState("");
  const load = useCallback(async () => { setBusy(true); setError(""); try { const [p, r] = await Promise.all([api<{ profile: Profile }>("/api/passenger/profile"), api<{ rides: Ride[] }>("/api/rides")]); setProfile(p.profile); setRides(r.rides); } catch (e) { setError(e instanceof Error ? e.message : "Could not load your account."); } finally { setBusy(false); } }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  async function logout() { await supabase.auth.signOut(); router.replace("/login"); }
  const active = rides.find((ride) => ["pending", "accepted", "ongoing"].includes(ride.status));
  return <ScrollView contentContainerStyle={styles.page}><View style={styles.top}><Text style={styles.brand}>TrustGO</Text><Pressable onPress={logout}><Text style={styles.logout}>Sign out</Text></Pressable></View>
    <Text style={styles.eyebrow}>YOUR JOURNEYS</Text><Text style={styles.title}>Hello{profile?.full_name ? `, ${profile.full_name.split(" ")[0]}` : " there"}.</Text><Text style={styles.sub}>A little more confidence, every trip.</Text>
    {busy ? <ActivityIndicator color="#1B554B" /> : error ? <Text style={styles.error}>{error}</Text> : null}
    <Pressable style={styles.primary} onPress={() => router.push("/book")}><Text style={styles.primaryTitle}>Plan a ride</Text><Text style={styles.primarySub}>Choose your pickup and destination</Text></Pressable>
    {active && <Pressable style={styles.active} onPress={() => router.push({ pathname: "/ride/[id]", params: { id: active.id } })}><Text style={styles.cardEyebrow}>ACTIVE RIDE · {active.status.toUpperCase()}</Text><Text style={styles.cardTitle}>{active.pickup_address} → {active.destination_address}</Text><Text style={styles.link}>View live journey →</Text></Pressable>}
    <View style={styles.grid}><Pressable style={styles.card} onPress={() => router.push("/rides")}><Text style={styles.icon}>◷</Text><Text style={styles.cardTitle}>Ride history</Text><Text style={styles.cardSub}>{rides.length} bookings</Text></Pressable><Pressable style={styles.card} onPress={() => router.push("/safety")}><Text style={styles.icon}>♡</Text><Text style={styles.cardTitle}>Safety toolkit</Text><Text style={styles.cardSub}>Contacts and SOS</Text></Pressable></View>
    <Pressable style={styles.card} onPress={() => router.push("/notifications")}><Text style={styles.cardTitle}>Notifications</Text><Text style={styles.cardSub}>Ride and account updates</Text></Pressable>
    <Pressable style={styles.card} onPress={() => router.push("/profile")}><Text style={styles.cardTitle}>Profile and preferences</Text><Text style={styles.cardSub}>{profile?.email ?? "Review your account details"}</Text></Pressable>
    <Text style={styles.note}>Ride and safety actions use the shared TrustGO backend. SOS creates an incident record and does not contact emergency services.</Text>
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 22, paddingTop: 56, paddingBottom: 36, gap: 16, backgroundColor: "#F5F8F6" }, top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, brand: { color: "#1B554B", fontWeight: "900", fontSize: 22 }, logout: { color: "#1B554B", fontWeight: "700" }, eyebrow: { color: "#6B8A80", letterSpacing: 2, fontWeight: "800", fontSize: 11, marginTop: 18 }, title: { color: "#192822", fontSize: 31, fontWeight: "800" }, sub: { color: "#65766E", fontSize: 15 }, primary: { backgroundColor: "#1B554B", padding: 22, borderRadius: 22, marginTop: 8 }, primaryTitle: { color: "white", fontSize: 21, fontWeight: "800" }, primarySub: { color: "#D4E7E0", marginTop: 8 }, active: { borderWidth: 1, borderColor: "#C6DDD4", backgroundColor: "#E8F3EE", padding: 18, borderRadius: 18 }, cardEyebrow: { color: "#568277", fontWeight: "800", letterSpacing: 1, fontSize: 11 }, card: { backgroundColor: "white", borderWidth: 1, borderColor: "#E0E9E4", padding: 18, borderRadius: 18, flex: 1 }, cardTitle: { color: "#20332B", fontSize: 16, fontWeight: "700", marginTop: 5 }, cardSub: { color: "#75847D", marginTop: 5, fontSize: 13 }, link: { color: "#1B554B", fontWeight: "800", marginTop: 12 }, grid: { flexDirection: "row", gap: 12 }, icon: { color: "#1B554B", fontSize: 23 }, note: { color: "#718079", fontSize: 12, lineHeight: 18, marginTop: 4 }, error: { color: "#A83232", padding: 10 } });
