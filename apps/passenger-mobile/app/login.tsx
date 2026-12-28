import { Link, router } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../lib/supabase";
import { api } from "../lib/api";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!email.trim() || !password) return Alert.alert("Check your details", "Enter your email and password.");
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
      const result = await api<{ profile: { role: string } }>("/api/auth/me");
      if (result.profile.role !== "passenger") {
        await supabase.auth.signOut();
        throw new Error("This account is not a passenger account. Use the TrustGO Driver app.");
      }
      router.replace("/home");
    } catch (error) { Alert.alert("Sign in failed", error instanceof Error ? error.message : "Try again."); }
    finally { setBusy(false); }
  }
  return <View style={styles.page}>
    <Text style={styles.brand}>Trust<Text style={{ color: "#1B554B" }}>GO</Text></Text>
    <Text style={styles.eyebrow}>PASSENGER</Text><Text style={styles.title}>Welcome back</Text>
    <Text style={styles.sub}>Sign in to plan a safer journey.</Text>
    <TextInput style={styles.input} placeholder="Email address" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
    <TextInput style={styles.input} placeholder="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
    <Pressable style={styles.button} disabled={busy} onPress={submit}><Text style={styles.buttonText}>{busy ? "Signing in…" : "Sign in"}</Text></Pressable>
    <Link href="/forgot-password" style={styles.link}>Forgot password?</Link>
    <Text style={styles.foot}>New to TrustGO? <Link href="/signup" style={styles.link}>Create passenger account</Link></Text>
  </View>;
}
const styles = StyleSheet.create({ page: { flex: 1, padding: 26, justifyContent: "center", backgroundColor: "#F5F8F6" }, brand: { fontSize: 30, color: "#1B554B", fontWeight: "900", marginBottom: 34 }, eyebrow: { color: "#568277", fontWeight: "800", letterSpacing: 2, fontSize: 12 }, title: { color: "#182521", fontSize: 34, fontWeight: "800", marginTop: 8 }, sub: { color: "#66746F", marginTop: 8, marginBottom: 24, fontSize: 16 }, input: { backgroundColor: "white", borderWidth: 1, borderColor: "#D8E3DE", borderRadius: 14, padding: 16, marginBottom: 12, fontSize: 16 }, button: { backgroundColor: "#1B554B", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 8 }, buttonText: { color: "white", fontWeight: "800", fontSize: 16 }, link: { color: "#1B554B", fontWeight: "700", textAlign: "center", marginTop: 18 }, foot: { textAlign: "center", color: "#66746F", marginTop: 26 } });
