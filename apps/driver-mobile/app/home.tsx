import { router, useFocusEffect } from "expo-router";
import * as Location from "expo-location";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, DriverPayload, Ride, Vehicle } from "../lib/api";
import { supabase } from "../lib/supabase";

type Profile = { full_name: string; gender: string | null; location: { is_online: boolean; is_available: boolean } | null; vehicle: Vehicle | null };
export default function Home() {
  const [data, setData] = useState<DriverPayload | null>(null); const [profile, setProfile] = useState<Profile | null>(null); const [busy, setBusy] = useState(true); const [error, setError] = useState(""); const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const load = useCallback(async () => { try { setError(""); const [d, p] = await Promise.all([api<DriverPayload>("/api/driver/rides"), api<{ profile: Profile }>("/api/driver/profile")]); setData(d); setProfile(p.profile); } catch (e) { setError(e instanceof Error ? e.message : "Could not load your driver account."); } finally { setBusy(false); } }, []);
  useFocusEffect(useCallback(() => { void load(); const timer = setInterval(() => { void load(); }, 7000); return () => clearInterval(timer); }, [load]));
  const approved = Boolean(profile?.vehicle?.is_verified);
  const online = profile?.location?.is_online === true;
  const hasActiveRide = Boolean(data?.myRides.some((ride) => ["accepted", "ongoing"].includes(ride.status)));
  useEffect(() => {
    if (!online) return;
    let subscription: Location.LocationSubscription | undefined;
    let active = true;
    void Location.watchPositionAsync(
      { accuracy: Location.Accuracy.Balanced, timeInterval: 15000, distanceInterval: 30 },
      (position) => {
        void api("/api/driver/location", { method: "PUT", body: JSON.stringify({ online: true, available: !hasActiveRide, lat: position.coords.latitude, lng: position.coords.longitude }) })
          .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Location update failed."); });
      },
    ).then((result) => { if (active) subscription = result; else result.remove(); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Location tracking is unavailable."); });
    return () => { active = false; subscription?.remove(); };
  }, [online, hasActiveRide]);
  async function toggleOnline() {
    setAvailabilityBusy(true);
    try {
      const online = !profile?.location?.is_online;
      if (online) {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (permission.status !== "granted") throw new Error("Location access is required to go online. Enable it in device settings and try again.");
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        const result = await api<{ location: Profile["location"] }>("/api/driver/location", { method: "PUT", body: JSON.stringify({ online: true, available: true, lat: position.coords.latitude, lng: position.coords.longitude }) });
        setProfile((p) => p ? { ...p, location: result.location } : p);
      } else {
        const result = await api<{ location: Profile["location"] }>("/api/driver/location", { method: "PUT", body: JSON.stringify({ online: false, available: false }) });
        setProfile((p) => p ? { ...p, location: result.location } : p);
      }
      await load();
    } catch (e) { Alert.alert("Availability not changed", e instanceof Error ? e.message : "Try again."); }
    finally { setAvailabilityBusy(false); }
  }
  async function reject(rideId: string) { try { await api("/api/driver/rides/reject", { method: "POST", body: JSON.stringify({ rideId }) }); await load(); } catch (e) { Alert.alert("Could not dismiss request", e instanceof Error ? e.message : "Refresh and try again."); } }
  async function accept(ride: Ride) { if (!profile?.vehicle) { router.push("/vehicle"); return; } try { await api("/api/driver/rides/accept", { method: "POST", body: JSON.stringify({ rideId: ride.id, vehicleId: profile.vehicle.id }) }); await load(); router.push({ pathname: "/ride/[id]", params: { id: ride.id } }); } catch (e) { Alert.alert("Could not accept ride", e instanceof Error ? e.message : "The booking may have changed. Refresh and try again."); } }
  async function logout() { await supabase.auth.signOut(); router.replace("/login"); }
  const active = data?.myRides.find((ride) => ["accepted", "ongoing"].includes(ride.status));
  return <ScrollView contentContainerStyle={styles.page}><View style={styles.top}><Text style={styles.brand}>TrustGO <Text style={styles.role}>DRIVER</Text></Text><Pressable onPress={logout}><Text style={styles.logout}>Sign out</Text></Pressable></View>
    <Text style={styles.eyebrow}>DRIVER WORKSPACE</Text><Text style={styles.title}>Welcome{profile?.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""}</Text>{busy && <ActivityIndicator color="#1B554B" />}{error ? <Text style={styles.error}>{error}</Text> : null}
    <View style={styles.avail}><View style={{ flex: 1 }}><Text style={styles.availTitle}>{online ? "You’re online" : "You’re offline"}</Text><Text style={styles.availSub}>{approved ? (online ? "Your position is shared while this app is open." : "Go online to receive eligible requests.") : "Verification approval is required before going online."}</Text></View><Pressable disabled={availabilityBusy || !approved} style={[styles.toggle, online && styles.toggleOn]} onPress={toggleOnline}><Text style={[styles.toggleText, online && styles.toggleTextOn]}>{availabilityBusy ? "…" : online ? "Go offline" : "Go online"}</Text></Pressable></View>
    {!approved && <Pressable style={styles.verify} onPress={() => router.push("/verification")}><Text style={styles.verifyTitle}>Complete driver verification</Text><Text style={styles.verifySub}>Upload six required private documents and submit for review.</Text><Text style={styles.link}>Open verification →</Text></Pressable>}
    {active && <Pressable style={styles.active} onPress={() => router.push({ pathname: "/ride/[id]", params: { id: active.id } })}><Text style={styles.eyebrow}>ACTIVE RIDE · {active.status.toUpperCase()}</Text><Text style={styles.cardTitle}>{active.pickup_address} → {active.destination_address}</Text><Text style={styles.link}>Open journey controls →</Text></Pressable>}
    <View style={styles.headingRow}><Text style={styles.heading}>Ride requests</Text><Text style={styles.small}>Refreshes automatically</Text></View>
    {data?.earnings && <View style={styles.earnings}><Text style={styles.eyebrow}>RECORDED EARNINGS</Text><Text style={styles.earningValue}>PKR {Number(data.earnings.total_earnings ?? 0).toLocaleString()}</Text><Text style={styles.meta}>{Number(data.earnings.completed_rides ?? 0)} completed rides · values supplied by TrustGO</Text></View>}
    {!data?.pendingRides.length && <View style={styles.empty}><Text style={styles.cardTitle}>No eligible requests right now</Text><Text style={styles.availSub}>You’ll see matching requests here while approved and online.</Text></View>}
    {data?.pendingRides.map((ride) => <View style={styles.card} key={ride.id}><View style={styles.row}><Text style={styles.category}>{ride.ride_category ?? "Ride"}</Text><Text style={styles.fare}>PKR {Number(ride.estimated_fare ?? 0).toLocaleString()}</Text></View><Text style={styles.address}>{ride.pickup_address} → {ride.destination_address}</Text><Text style={styles.meta}>{ride.distance_km ? `${Number(ride.distance_km).toFixed(1)} km` : "Distance pending"}</Text><View style={styles.rowButtons}><Pressable style={styles.accept} onPress={() => accept(ride)}><Text style={styles.acceptText}>Accept request</Text></Pressable><Pressable style={styles.reject} onPress={() => reject(ride.id)}><Text style={styles.rejectText}>Dismiss</Text></Pressable></View></View>)}
    <View style={styles.quick}><Pressable style={styles.quickCard} onPress={() => router.push("/vehicle")}><Text style={styles.quickTitle}>Vehicle & profile</Text><Text style={styles.meta}>{profile?.vehicle ? `${profile.vehicle.make} ${profile.vehicle.model}` : "Add a vehicle"}</Text></Pressable><Pressable style={styles.quickCard} onPress={() => router.push("/verification")}><Text style={styles.quickTitle}>Verification</Text><Text style={styles.meta}>Application and documents</Text></Pressable></View><Pressable style={styles.history} onPress={() => router.push("/notifications")}><Text style={styles.cardTitle}>Notifications and safety alerts</Text><Text style={styles.meta}>Ride and account updates</Text></Pressable>
    <Text style={styles.heading}>Ride history</Text>{data?.myRides.filter((ride) => ["completed", "cancelled"].includes(ride.status)).slice(0, 10).map((ride) => <Pressable style={styles.history} key={ride.id} onPress={() => router.push({ pathname: "/ride/[id]", params: { id: ride.id } })}><Text style={styles.cardTitle}>{ride.pickup_address} → {ride.destination_address}</Text><Text style={styles.meta}>{ride.status} · PKR {Number(ride.final_fare ?? ride.estimated_fare ?? 0).toLocaleString()}</Text></Pressable>)}
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 20, paddingTop: 55, paddingBottom: 40, gap: 15 }, top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, brand: { color: "#1B554B", fontWeight: "900", fontSize: 21 }, role: { color: "#80928A", fontSize: 10, letterSpacing: 1.2 }, logout: { color: "#1B554B", fontWeight: "700" }, eyebrow: { color: "#6B8A80", letterSpacing: 1.5, fontWeight: "800", fontSize: 10, marginTop: 7 }, title: { color: "#1D2B24", fontSize: 29, fontWeight: "800" }, avail: { flexDirection: "row", alignItems: "center", backgroundColor: "white", borderWidth: 1, borderColor: "#DDE7E1", padding: 15, borderRadius: 17 }, availTitle: { color: "#20332B", fontSize: 16, fontWeight: "800" }, availSub: { color: "#75827B", fontSize: 12, lineHeight: 17, marginTop: 4 }, toggle: { backgroundColor: "#E7F2EC", paddingVertical: 12, paddingHorizontal: 13, borderRadius: 12 }, toggleOn: { backgroundColor: "#1B554B" }, toggleText: { color: "#1B554B", fontWeight: "800", fontSize: 12 }, toggleTextOn: { color: "white" }, verify: { backgroundColor: "#FFF4DF", borderRadius: 16, padding: 16 }, verifyTitle: { color: "#67481D", fontWeight: "800", fontSize: 16 }, verifySub: { color: "#786749", fontSize: 12, marginTop: 5, lineHeight: 17 }, link: { color: "#1B554B", fontWeight: "800", marginTop: 10 }, active: { backgroundColor: "#E7F2EC", borderRadius: 16, padding: 16 }, headingRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 }, heading: { color: "#20332B", fontSize: 19, fontWeight: "800" }, small: { color: "#86928B", fontSize: 10 }, earnings: { backgroundColor: "white", borderColor: "#DCE7E0", borderWidth: 1, borderRadius: 15, padding: 15 }, earningValue: { color: "#1B554B", fontWeight: "900", fontSize: 24, marginTop: 5 }, card: { backgroundColor: "white", borderRadius: 16, borderWidth: 1, borderColor: "#DFE8E2", padding: 15 }, row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, category: { color: "#1B554B", fontWeight: "800" }, fare: { color: "#20332B", fontWeight: "800" }, address: { color: "#25372F", fontWeight: "700", marginTop: 9 }, meta: { color: "#77837C", fontSize: 12, marginTop: 5 }, rowButtons: { flexDirection: "row", gap: 9, marginTop: 13 }, accept: { flex: 1, backgroundColor: "#1B554B", borderRadius: 11, padding: 12, alignItems: "center" }, acceptText: { color: "white", fontWeight: "800", fontSize: 12 }, reject: { borderRadius: 11, padding: 12, backgroundColor: "#F1F4F2" }, rejectText: { color: "#68766E", fontWeight: "700", fontSize: 12 }, empty: { padding: 15, backgroundColor: "white", borderRadius: 15 }, cardTitle: { color: "#25372F", fontWeight: "800", marginTop: 4 }, quick: { flexDirection: "row", gap: 10 }, quickCard: { flex: 1, padding: 14, borderRadius: 15, backgroundColor: "white", borderColor: "#DFE8E2", borderWidth: 1 }, quickTitle: { color: "#1B554B", fontWeight: "800", fontSize: 13 }, history: { backgroundColor: "white", borderRadius: 13, padding: 13, borderColor: "#E3EAE5", borderWidth: 1 }, error: { color: "#A43A34" } });
