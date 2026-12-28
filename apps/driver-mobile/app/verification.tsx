import { router } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, Vehicle } from "../lib/api";

const required = [
  ["cnic_front", "CNIC front"], ["cnic_back", "CNIC back"],
  ["driving_license", "Driving licence"], ["vehicle_registration", "Vehicle registration"],
  ["vehicle_photo", "Vehicle photograph"], ["profile_photo", "Driver profile photograph"],
] as const;
type Doc = { id: string; document_type: string; created_at: string };
type Application = { id: string; status: string; rejection_reason: string | null } | null;
export default function Verification() {
  const [application, setApplication] = useState<Application>(null); const [documents, setDocuments] = useState<Doc[]>([]); const [vehicle, setVehicle] = useState<Vehicle | null>(null); const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const load = useCallback(async () => { try { setError(""); const result = await api<{ application: Application; documents: Doc[]; vehicles: Vehicle[] }>("/api/driver/verification"); setApplication(result.application); setDocuments(result.documents); setVehicle(result.vehicles[0] ?? null); } catch (e) { setError(e instanceof Error ? e.message : "Could not load verification."); } }, []);
  useEffect(() => { const initial = setTimeout(() => { void load(); }, 0); return () => clearTimeout(initial); }, [load]);
  async function upload(documentType: string) {
    if (!vehicle) { Alert.alert("Add a vehicle first", "The verification application needs a vehicle. Save your vehicle details, then return here."); router.push("/vehicle"); return; }
    setBusy(documentType);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) throw new Error("Photo library access is needed to select this document image.");
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0]; const form = new FormData();
      form.append("documentType", documentType); form.append("vehicleId", vehicle.id);
      form.append("file", { uri: asset.uri, name: asset.fileName ?? `${documentType}.jpg`, type: asset.mimeType ?? "image/jpeg" } as unknown as Blob);
      await api("/api/driver/verification/documents", { method: "POST", body: form });
      await load();
    } catch (e) { Alert.alert("Upload failed", e instanceof Error ? e.message : "Try again."); }
    finally { setBusy(""); }
  }
  async function submit() {
    if (!application?.id || required.some(([kind]) => !documents.some((doc) => doc.document_type === kind))) return;
    Alert.alert("Submit for review?", "This sends your six uploaded document records to TrustGO administrators. You cannot change the application while it is under review.", [{ text: "Not yet", style: "cancel" }, { text: "Submit application", onPress: () => { void (async () => { setBusy("submit"); try { await api("/api/driver/verification/submit", { method: "POST", body: JSON.stringify({ applicationId: application.id }) }); await load(); Alert.alert("Application submitted", "Your documents are stored privately and your application is pending review."); } catch (e) { Alert.alert("Could not submit", e instanceof Error ? e.message : "Refresh and try again."); } finally { setBusy(""); } })(); } }]);
  }
  const canSubmit = application?.status === "draft" && required.every(([kind]) => documents.some((doc) => doc.document_type === kind));
  return <ScrollView contentContainerStyle={styles.page}><Pressable onPress={() => router.back()}><Text style={styles.back}>‹  Driver home</Text></Pressable><Text style={styles.title}>Driver verification</Text><Text style={styles.sub}>Documents are uploaded to TrustGO’s private verification storage. Upload each required type, then submit once.</Text>
    {error ? <Text style={styles.error}>{error}</Text> : null}<View style={styles.status}><Text style={styles.label}>APPLICATION STATUS</Text><Text style={styles.statusValue}>{application?.status ?? "Not started"}</Text>{application?.rejection_reason ? <Text style={styles.rejectReason}>Reason: {application.rejection_reason}</Text> : null}</View>
    {!vehicle && <Pressable style={styles.notice} onPress={() => router.push("/vehicle")}><Text style={styles.noticeTitle}>Vehicle details required</Text><Text style={styles.sub}>Add a vehicle before uploading documents.</Text></Pressable>}
    {required.map(([kind, title]) => { const uploaded = documents.some((doc) => doc.document_type === kind); const blocked = application?.status === "pending" || application?.status === "approved"; return <View key={kind} style={styles.doc}><View style={{ flex: 1 }}><Text style={styles.docTitle}>{title}</Text><Text style={uploaded ? styles.done : styles.missing}>{uploaded ? "Uploaded to private storage" : "Required · choose a clear photo"}</Text></View><Pressable style={[styles.upload, blocked && styles.disabled]} disabled={Boolean(busy) || blocked} onPress={() => upload(kind)}><Text style={styles.uploadText}>{busy === kind ? "Uploading…" : uploaded ? "Replace" : "Choose"}</Text></Pressable></View>; })}
    {application?.status === "pending" && <View style={styles.notice}><Text style={styles.noticeTitle}>Under administrator review</Text><Text style={styles.sub}>You cannot go online until the existing backend confirms approval.</Text></View>}
    {application?.status === "approved" && <View style={styles.approved}><Text style={styles.approvedTitle}>Approved</Text><Text style={styles.sub}>Your driver application is approved. Ride eligibility is checked by the backend when you go online and accept requests.</Text></View>}
    {canSubmit && <Pressable disabled={Boolean(busy)} style={styles.submit} onPress={submit}><Text style={styles.submitText}>{busy === "submit" ? "Submitting…" : "Submit application for review"}</Text></Pressable>}
    <Text style={styles.foot}>The app never creates public document links. Signed document viewing is not needed for submission.</Text>
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 21, paddingTop: 54, paddingBottom: 40, gap: 11 }, back: { color: "#1B554B", fontWeight: "800" }, title: { color: "#1D2B24", fontSize: 30, fontWeight: "800" }, sub: { color: "#718078", lineHeight: 19, fontSize: 13 }, status: { backgroundColor: "#EAF3EE", padding: 15, borderRadius: 15, marginVertical: 5 }, label: { color: "#668477", fontSize: 10, fontWeight: "800", letterSpacing: 1.2 }, statusValue: { color: "#1B554B", fontSize: 20, fontWeight: "800", marginTop: 4, textTransform: "capitalize" }, rejectReason: { color: "#9B3934", marginTop: 6 }, doc: { backgroundColor: "white", borderWidth: 1, borderColor: "#DFE8E2", borderRadius: 14, padding: 13, flexDirection: "row", alignItems: "center", gap: 8 }, docTitle: { color: "#26372F", fontWeight: "800" }, done: { color: "#24764E", fontSize: 11, marginTop: 5 }, missing: { color: "#7C8881", fontSize: 11, marginTop: 5 }, upload: { backgroundColor: "#E7F2EC", paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10 }, uploadText: { color: "#1B554B", fontWeight: "800", fontSize: 12 }, disabled: { opacity: 0.45 }, submit: { backgroundColor: "#1B554B", padding: 15, borderRadius: 13, alignItems: "center", marginTop: 8 }, submitText: { color: "white", fontWeight: "800" }, foot: { color: "#818B85", fontSize: 11, lineHeight: 16, marginTop: 3 }, notice: { backgroundColor: "#FFF4DF", padding: 14, borderRadius: 14, gap: 4 }, noticeTitle: { color: "#68491D", fontWeight: "800" }, approved: { backgroundColor: "#E7F2EC", padding: 14, borderRadius: 14, gap: 4 }, approvedTitle: { color: "#1B554B", fontWeight: "800", fontSize: 17 }, error: { color: "#A43A34" } });
