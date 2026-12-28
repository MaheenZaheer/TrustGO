import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, Ride } from "../../lib/api";
import { MapPanel, Point } from "../../components/MapPanel";
import { supabase } from "../../lib/supabase";

type Driver = { full_name: string; phone: string | null; gender: string | null; vehicle_type: string | null; make: string | null; model: string | null; color: string | null; registration_number: string | null };
type DriverLocation = { latitude: number; longitude: number } | null;
export default function RideDetails() {
  const { id } = useLocalSearchParams<{ id: string }>(); const [ride, setRide] = useState<Ride | null>(null); const [driver, setDriver] = useState<Driver | null>(null); const [location, setLocation] = useState<DriverLocation>(null); const [pin, setPin] = useState(""); const [error, setError] = useState("");
  const load = useCallback(async (withPin = false) => {
    if (!id) return;
    try {
      const result = await api<{ rides: Ride[] }>("/api/rides"); const current = result.rides.find((item) => item.id === id) ?? null; setRide(current); setError("");
      if (current?.driver_id) {
        const [d, l] = await Promise.all([api<{ driver: Driver | null }>(`/api/rides/driver?rideId=${encodeURIComponent(id)}`), api<{ location: DriverLocation }>(`/api/rides/driver/location?rideId=${encodeURIComponent(id)}`)]);
        setDriver(d.driver); setLocation(l.location);
      } else { setDriver(null); setLocation(null); }
      if (withPin && current && ["pending", "accepted"].includes(current.status)) {
        const pinResult = await api<{ pinCode: string }>(`/api/rides/pin?rideId=${encodeURIComponent(id)}`); setPin(pinResult.pinCode);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Ride information is temporarily unavailable."); }
  }, [id]);
  useEffect(() => {
    const initial = setTimeout(() => { void load(true); }, 0);
    const timer = setInterval(() => { void load(false); }, 6000);
    const channel = id ? supabase.channel(`passenger-ride-${id}`).on("postgres_changes", { event: "UPDATE", schema: "public", table: "rides", filter: `id=eq.${id}` }, () => { void load(false); }).subscribe() : null;
    return () => { clearTimeout(initial); clearInterval(timer); if (channel) void supabase.removeChannel(channel); };
  }, [id, load]);
  async function cancel() { Alert.alert("Cancel this booking?", "The booking may no longer be cancellable after the driver starts the ride.", [{ text: "Keep booking", style: "cancel" }, { text: "Cancel ride", style: "destructive", onPress: () => { void (async () => { try { await api("/api/rides/cancel", { method: "POST", body: JSON.stringify({ rideId: id }) }); await load(); } catch (e) { Alert.alert("Could not cancel", e instanceof Error ? e.message : "Refresh and try again."); } })(); } }]); }
  const pickup = ride ? { latitude: ride.pickup_latitude, longitude: ride.pickup_longitude } : null;
  const destination = ride ? { latitude: ride.destination_latitude, longitude: ride.destination_longitude } : null;
  let route: Point[] = [];
  if (Array.isArray((ride as (Ride & { route_coordinates?: unknown }) | null)?.route_coordinates)) {
    route = ((ride as Ride & { route_coordinates: unknown[] }).route_coordinates).flatMap((point) => Array.isArray(point) && typeof point[0] === "number" && typeof point[1] === "number" ? [{ latitude: point[1], longitude: point[0] }] : []);
  }
  return <ScrollView contentContainerStyle={styles.page}><Pressable onPress={() => router.replace("/home")}><Text style={styles.back}>‹  Passenger home</Text></Pressable><Text style={styles.title}>Your journey</Text>{error ? <Text style={styles.error}>{error}</Text> : null}{ride ? <>
    <View style={styles.statusCard}><Text style={styles.label}>CURRENT STATUS</Text><Text style={styles.status}>{ride.status === "pending" ? "Finding your driver" : ride.status === "accepted" ? "Driver assigned" : ride.status === "ongoing" ? "Journey in progress" : ride.status}</Text><Text style={styles.hint}>Updates refresh automatically while this screen is open.</Text></View>
    <MapPanel pickup={pickup} destination={destination} driver={location ? { latitude: location.latitude, longitude: location.longitude } : null} route={route} />
    <View style={styles.card}><Text style={styles.place}>Pickup</Text><Text style={styles.address}>{ride.pickup_address}</Text><Text style={styles.place}>Destination</Text><Text style={styles.address}>{ride.destination_address}</Text><Text style={styles.fare}>PKR {Number(ride.final_fare ?? ride.estimated_fare ?? 0).toLocaleString()}</Text></View>
    {driver && <View style={styles.card}><Text style={styles.heading}>Your driver</Text><Text style={styles.address}>{driver.full_name}{driver.gender ? ` · ${driver.gender}` : ""}</Text><Text style={styles.hint}>{[driver.color, driver.make, driver.model, driver.vehicle_type].filter(Boolean).join(" ")}</Text>{driver.registration_number ? <Text style={styles.hint}>Plate {driver.registration_number}</Text> : null}{driver.phone ? <Text style={styles.hint}>{driver.phone}</Text> : null}</View>}
    {pin ? <View style={styles.pinCard}><Text style={styles.label}>YOUR RIDE PIN</Text><Text style={styles.pin}>{pin}</Text><Text style={styles.hint}>Show this code to your assigned driver at pickup. Do not share it beforehand.</Text></View> : null}
    {["pending", "accepted"].includes(ride.status) && <Pressable style={styles.cancel} onPress={cancel}><Text style={styles.cancelText}>Cancel booking</Text></Pressable>}
    {ride.status === "ongoing" && <Text style={styles.safety}>Need help? Open Safety Toolkit to record an SOS incident. This does not contact emergency services.</Text>}
  </> : !error ? <Text style={styles.hint}>Loading ride…</Text> : null}</ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 20, paddingTop: 54, paddingBottom: 38, gap: 14 }, back: { color: "#1B554B", fontWeight: "800" }, title: { color: "#1D2B24", fontSize: 29, fontWeight: "800" }, statusCard: { backgroundColor: "#E7F2EC", borderRadius: 17, padding: 16 }, label: { color: "#648477", fontSize: 10, fontWeight: "800", letterSpacing: 1.4 }, status: { color: "#1B554B", fontSize: 20, fontWeight: "800", marginTop: 5, textTransform: "capitalize" }, hint: { color: "#75827B", fontSize: 12, marginTop: 5 }, card: { backgroundColor: "white", borderRadius: 17, padding: 16, borderColor: "#DFE8E2", borderWidth: 1 }, place: { color: "#608476", fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1, marginTop: 6 }, address: { color: "#26372F", fontWeight: "700", marginTop: 4 }, fare: { color: "#1B554B", fontWeight: "900", fontSize: 20, marginTop: 15 }, heading: { color: "#20332B", fontWeight: "800", fontSize: 18 }, pinCard: { alignItems: "center", backgroundColor: "white", borderRadius: 17, padding: 18, borderColor: "#C9DFD4", borderWidth: 1 }, pin: { color: "#1B554B", fontSize: 42, fontWeight: "900", letterSpacing: 8, marginVertical: 8 }, cancel: { backgroundColor: "#F7E9E8", borderRadius: 13, padding: 15, alignItems: "center" }, cancelText: { color: "#A43A34", fontWeight: "800" }, error: { color: "#A43A34" }, safety: { color: "#7D5B24", backgroundColor: "#FFF4DC", padding: 14, borderRadius: 13, lineHeight: 19 } });
