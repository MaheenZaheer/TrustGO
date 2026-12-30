import React, { useEffect, useState } from "react";
import { StatusBar } from "expo-status-bar";
import {
  ActivityIndicator,
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { isSupabaseConfigured, supabase } from "./src/lib/supabase";
import { trustgoFetch } from "./src/lib/api";

type UserProfile = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: "passenger" | "driver" | "admin" | string;
};

type RideSummary = {
  id: string;
  status: string;
  pickup_address: string;
  destination_address: string;
  estimated_fare: number | null;
  final_fare: number | null;
  agreed_fare?: number | null;
};

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [rides, setRides] = useState<RideSummary[]>([]);
  const [sosNotes, setSosNotes] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    let mounted = true;
    async function restore() {
      if (!isSupabaseConfigured) {
        if (mounted) setLoading(false);
        return;
      }
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token ?? null;
      if (mounted && accessToken) {
        setToken(accessToken);
        await loadAccount(accessToken);
      }
      if (mounted) setLoading(false);
    }
    void restore();

    const { data: authListener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        const nextToken = session?.access_token ?? null;
        setToken(nextToken);
        if (!nextToken) {
          setProfile(null);
          setRides([]);
        }
      }
    );

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  async function loadAccount(accessToken: string) {
    try {
      const me = await trustgoFetch<{ profile: UserProfile }>(
        "/api/auth/me",
        accessToken
      );
      setProfile(me.profile);
      if (me.profile.role === "passenger") {
        const data = await trustgoFetch<{ rides: RideSummary[] }>(
          "/api/rides",
          accessToken
        );
        setRides(data.rides);
      } else if (me.profile.role === "driver") {
        const data = await trustgoFetch<{ myRides: RideSummary[] }>(
          "/api/driver/rides",
          accessToken
        );
        setRides(data.myRides);
      }
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Could not load account."
      );
    }
  }

  async function handleSignIn() {
    setBusy(true);
    setStatusMessage("");
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error || !data.session?.access_token) {
        throw new Error(error?.message ?? "Sign in failed.");
      }
      setToken(data.session.access_token);
      await loadAccount(data.session.access_token);
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Sign in failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleTriggerSos() {
    if (!token) return;
    setBusy(true);
    setStatusMessage("");
    try {
      const activeRide = rides.find((r) =>
        ["pending", "accepted", "ongoing"].includes(r.status)
      );
      const res = await trustgoFetch<{
        confirmed: boolean;
        notificationDelivered: boolean;
      }>("/api/safety/sos", token, {
        method: "POST",
        body: JSON.stringify({
          ...(activeRide ? { rideId: activeRide.id } : {}),
          notes: sosNotes.trim(),
        }),
      });
      setSosNotes("");
      Alert.alert(
        "SOS Sent",
        res.notificationDelivered
          ? "Emergency alert recorded and administrators notified."
          : "Emergency incident recorded (admin notification pending)."
      );
    } catch (err) {
      Alert.alert(
        "SOS Failed",
        err instanceof Error
          ? err.message
          : "Call local emergency services directly."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    setToken(null);
    setProfile(null);
    setRides([]);
    setStatusMessage("");
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.centered}>
        <ActivityIndicator size="large" color="#0F766E" />
      </SafeAreaView>
    );
  }

  if (!isSupabaseConfigured) {
    return (
      <SafeAreaView style={styles.centered}>
        <Text style={styles.title}>TrustGO Mobile</Text>
        <Text style={styles.subtitle}>
          Configure EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY, and
          EXPO_PUBLIC_API_URL in mobile/.env before running.
        </Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.brand}>
          Trust<Text style={styles.brandAccent}>GO</Text>
        </Text>
        {profile && (
          <TouchableOpacity onPress={handleSignOut} style={styles.logoutBtn}>
            <Text style={styles.logoutText}>Log out</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {!profile ? (
          <View style={styles.card}>
            <Text style={styles.title}>Sign in</Text>
            <Text style={styles.subtitle}>
              Uses the same Supabase Auth account and backend APIs as TrustGO
              Web.
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Email"
              autoCapitalize="none"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
            <TextInput
              style={styles.input}
              placeholder="Password"
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />
            <TouchableOpacity
              disabled={busy}
              onPress={handleSignIn}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>
                {busy ? "Signing in..." : "Sign in"}
              </Text>
            </TouchableOpacity>
            {statusMessage ? (
              <Text style={styles.errorText}>{statusMessage}</Text>
            ) : null}
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.eyebrow}>
                {profile.role.toUpperCase()} PORTAL
              </Text>
              <Text style={styles.title}>
                {profile.full_name || profile.email || "TrustGO User"}
              </Text>
              <Text style={styles.subtitle}>
                Connected to TrustGO shared backend. Use the web console for
                admin operations.
              </Text>
            </View>

            {profile.role === "passenger" || profile.role === "driver" ? (
              <View style={styles.sosCard}>
                <Text style={styles.sosTitle}>EMERGENCY SOS</Text>
                <Text style={styles.sosSubtitle}>
                  Works with or without an active ride.
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder="Optional emergency message"
                  value={sosNotes}
                  onChangeText={setSosNotes}
                />
                <TouchableOpacity
                  disabled={busy}
                  onPress={handleTriggerSos}
                  style={styles.sosBtn}
                >
                  <Text style={styles.sosBtnText}>
                    {busy ? "Sending..." : "Send SOS Alert"}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                Recent Rides ({rides.length})
              </Text>
              {rides.length === 0 ? (
                <Text style={styles.subtitle}>No rides found yet.</Text>
              ) : (
                rides.slice(0, 5).map((ride) => (
                  <View key={ride.id} style={styles.rideRow}>
                    <Text style={styles.rideStatus}>
                      {ride.status.toUpperCase()} · PKR{" "}
                      {ride.agreed_fare ?? ride.final_fare ?? ride.estimated_fare ?? "—"}
                    </Text>
                    <Text style={styles.rideAddr}>
                      From: {ride.pickup_address}
                    </Text>
                    <Text style={styles.rideAddr}>
                      To: {ride.destination_address}
                    </Text>
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F3F5F8" },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "#F3F5F8",
  },
  header: {
    backgroundColor: "#0B1220",
    paddingHorizontal: 20,
    paddingVertical: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brand: { color: "#FFFFFF", fontSize: 22, fontWeight: "800" },
  brandAccent: { color: "#10B981" },
  logoutBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.25)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  logoutText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  content: { padding: 16, gap: 14 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    padding: 18,
  },
  sosCard: {
    backgroundColor: "#FFF1F2",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#FECDD3",
    padding: 18,
  },
  sosTitle: { color: "#BE123C", fontSize: 12, fontWeight: "800" },
  sosSubtitle: { color: "#9F1239", fontSize: 12, marginTop: 2, marginBottom: 10 },
  eyebrow: {
    color: "#0F766E",
    fontSize: 11,
    fontWeight: "800",
    marginBottom: 4,
  },
  title: { color: "#0F172A", fontSize: 20, fontWeight: "800" },
  sectionTitle: { color: "#0F172A", fontSize: 16, fontWeight: "700", marginBottom: 8 },
  subtitle: { color: "#475569", fontSize: 13, marginTop: 4, marginBottom: 12 },
  input: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    fontSize: 14,
  },
  primaryBtn: {
    backgroundColor: "#0F766E",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  sosBtn: {
    backgroundColor: "#E11D48",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  sosBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  errorText: { color: "#BE123C", fontSize: 12, marginTop: 8 },
  rideRow: {
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
    paddingTop: 10,
    marginTop: 10,
  },
  rideStatus: { color: "#0F766E", fontSize: 12, fontWeight: "700" },
  rideAddr: { color: "#334155", fontSize: 12, marginTop: 2 },
});
