import { Link } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../lib/supabase";

export default function ForgotPassword() {
  const [email, setEmail] = useState(""); const [busy, setBusy] = useState(false);
  async function submit() {
    if (!email.includes("@")) return Alert.alert("Enter your email", "Use the email address on your TrustGO account.");
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: "trustgo-passenger://reset-password" });
    setBusy(false);
    Alert.alert(error ? "Could not send reset email" : "Check your inbox", error?.message ?? "If an account exists for this address, Supabase will send a password reset link. Open it on this device to finish.");
  }
  return <View style={styles.page}><Text style={styles.brand}>TrustGO</Text><Text style={styles.title}>Reset password</Text><Text style={styles.sub}>We’ll send a password reset link to your account email.</Text><TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email address" keyboardType="email-address" autoCapitalize="none" /><Pressable style={styles.button} onPress={submit} disabled={busy}><Text style={styles.buttonText}>{busy ? "Sending…" : "Send reset link"}</Text></Pressable><Link href="/login" style={styles.link}>Back to sign in</Link></View>;
}
const styles = StyleSheet.create({ page: { flex: 1, padding: 26, justifyContent: "center", backgroundColor: "#F5F8F6" }, brand: { fontSize: 28, color: "#1B554B", fontWeight: "900", marginBottom: 28 }, title: { color: "#182521", fontSize: 32, fontWeight: "800" }, sub: { color: "#66746F", marginVertical: 12 }, input: { backgroundColor: "white", borderWidth: 1, borderColor: "#D8E3DE", borderRadius: 14, padding: 16 }, button: { backgroundColor: "#1B554B", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 15 }, buttonText: { color: "white", fontWeight: "800" }, link: { textAlign: "center", color: "#1B554B", marginTop: 20, fontWeight: "700" } });
