import { Link, router } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../lib/supabase";

export default function Signup() {
  const [name, setName] = useState(""); const [phone, setPhone] = useState("");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [busy, setBusy] = useState(false);
  async function submit() {
    if (name.trim().length < 2 || phone.trim().length < 5 || !email.includes("@") || password.length < 8) return Alert.alert("Check your details", "Enter your name, phone, valid email and a password with at least 8 characters.");
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim(), phone: phone.trim(), role: "passenger" } } });
      if (error) throw error;
      if (!data.session) Alert.alert("Check your email", "Confirm your TrustGO account, then return here to sign in.");
      else router.replace("/home");
    } catch (error) { Alert.alert("Registration failed", error instanceof Error ? error.message : "Try again."); }
    finally { setBusy(false); }
  }
  return <View style={styles.page}><Text style={styles.brand}>Trust<Text style={{ color: "#1B554B" }}>GO</Text></Text><Text style={styles.eyebrow}>PASSENGER ACCOUNT</Text><Text style={styles.title}>Get started</Text><Text style={styles.sub}>Your account is shared with the TrustGO web platform.</Text>
    <TextInput style={styles.input} placeholder="Full name" value={name} onChangeText={setName} autoComplete="name" />
    <TextInput style={styles.input} placeholder="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
    <TextInput style={styles.input} placeholder="Email address" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
    <TextInput style={styles.input} placeholder="Password (8+ characters)" value={password} onChangeText={setPassword} secureTextEntry />
    <Pressable style={styles.button} disabled={busy} onPress={submit}><Text style={styles.buttonText}>{busy ? "Creating account…" : "Create account"}</Text></Pressable>
    <Text style={styles.foot}>Already registered? <Link href="/login" style={styles.link}>Sign in</Link></Text>
  </View>;
}
const styles = StyleSheet.create({ page: { flex: 1, padding: 26, justifyContent: "center", backgroundColor: "#F5F8F6" }, brand: { fontSize: 30, color: "#1B554B", fontWeight: "900", marginBottom: 25 }, eyebrow: { color: "#568277", fontWeight: "800", letterSpacing: 2, fontSize: 12 }, title: { color: "#182521", fontSize: 32, fontWeight: "800", marginTop: 8 }, sub: { color: "#66746F", marginVertical: 10, fontSize: 15 }, input: { backgroundColor: "white", borderWidth: 1, borderColor: "#D8E3DE", borderRadius: 14, padding: 14, marginTop: 10, fontSize: 16 }, button: { backgroundColor: "#1B554B", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 18 }, buttonText: { color: "white", fontWeight: "800", fontSize: 16 }, foot: { textAlign: "center", color: "#66746F", marginTop: 22 }, link: { color: "#1B554B", fontWeight: "700" } });
