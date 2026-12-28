import { router } from "expo-router";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api } from "../lib/api";
import { MapPanel, Point } from "../components/MapPanel";

type FareCategory = { rideCategory: string; description: string; baseFare: number; ratePerKm: number };
type Place = { name: string; lat: number; lng: number };
type Estimate = { fare: { finalFare: number; distanceKm: number }; durationMinutes: number; routeCoordinates: [number, number][] };
export default function Book() {
  const [pickup, setPickup] = useState<Place | null>(null); const [destination, setDestination] = useState<Place | null>(null);
  const [search, setSearch] = useState(""); const [mode, setMode] = useState<"pickup" | "destination">("pickup");
  const [categories, setCategories] = useState<FareCategory[]>([]); const [category, setCategory] = useState(""); const [estimate, setEstimate] = useState<Estimate | null>(null); const [busy, setBusy] = useState(false);
  const bookingInFlight = useRef(false);
  useEffect(() => { void api<{ categories: FareCategory[] }>("/api/rides/config").then((result) => { setCategories(result.categories); setCategory(result.categories[0]?.rideCategory ?? ""); }).catch((error) => Alert.alert("Pricing unavailable", error instanceof Error ? error.message : "Try again.")); }, []);
  async function useCurrentLocation() {
    setBusy(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") throw new Error("Location permission is needed to use your current position. You can still search for and select locations.");
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const points = await Location.reverseGeocodeAsync(position.coords);
      const place = { name: points[0] ? [points[0].name, points[0].street, points[0].city].filter(Boolean).join(", ") : "Current location", lat: position.coords.latitude, lng: position.coords.longitude };
      assign(place);
    } catch (error) { Alert.alert("Location unavailable", error instanceof Error ? error.message : "Try again."); }
    finally { setBusy(false); }
  }
  function assign(place: Place) { if (mode === "pickup") setPickup(place); else setDestination(place); setEstimate(null); }
  async function searchPlace() {
    if (!search.trim()) return;
    setBusy(true);
    try {
      const results = await Location.geocodeAsync(search.trim());
      if (!results.length) throw new Error("No matching location was found. Try a nearby street or landmark.");
      const point = results[0]; const addresses = await Location.reverseGeocodeAsync(point);
      const address = addresses[0];
      assign({ name: address ? [address.name, address.street, address.city, address.region].filter(Boolean).join(", ") || search.trim() : search.trim(), lat: point.latitude, lng: point.longitude });
    } catch (error) { Alert.alert("Location search failed", error instanceof Error ? error.message : "Try another search."); }
    finally { setBusy(false); }
  }
  async function getEstimate() {
    if (!pickup || !destination) return Alert.alert("Choose both locations", "Set a pickup and a destination before requesting a fare.");
    if (!category || !categories.length) return Alert.alert("Pricing unavailable", "Wait for the active ride categories to load, then try again.");
    setBusy(true);
    try {
      const result = await api<{ estimate: Estimate }>("/api/rides/estimate", { method: "POST", body: JSON.stringify({ pickup, destination, rideCategory: category }) });
      setEstimate(result.estimate);
    } catch (error) { Alert.alert("Estimate unavailable", error instanceof Error ? error.message : "Try different locations."); }
    finally { setBusy(false); }
  }
  async function book() {
    if (bookingInFlight.current || !pickup || !destination || !estimate || !category) return;
    bookingInFlight.current = true;
    setBusy(true);
    try {
      const result = await api<{ booking: { id: string } }>("/api/rides/book", { method: "POST", body: JSON.stringify({ pickup, destination, rideCategory: category, paymentMethod: "cash" }) });
      router.replace({ pathname: "/ride/[id]", params: { id: result.booking.id } });
    } catch (error) { Alert.alert("Could not book", error instanceof Error ? error.message : "Refresh your estimate and try again."); }
    finally { bookingInFlight.current = false; setBusy(false); }
  }
  const route: Point[] = estimate?.routeCoordinates.map(([longitude, latitude]) => ({ latitude, longitude })) ?? [];
  return <ScrollView contentContainerStyle={styles.page}>
    <Pressable onPress={() => router.back()}><Text style={styles.back}>‹  Back</Text></Pressable><Text style={styles.title}>Plan your ride</Text><Text style={styles.sub}>Search or tap the map to set a location. The server calculates the final route and fare.</Text>
    <View style={styles.modeRow}><Pressable style={[styles.mode, mode === "pickup" && styles.modeOn]} onPress={() => setMode("pickup")}><Text style={[styles.modeText, mode === "pickup" && styles.modeTextOn]}>1 · Pickup</Text></Pressable><Pressable style={[styles.mode, mode === "destination" && styles.modeOn]} onPress={() => setMode("destination")}><Text style={[styles.modeText, mode === "destination" && styles.modeTextOn]}>2 · Destination</Text></Pressable></View>
    <MapPanel pickup={pickup ? { latitude: pickup.lat, longitude: pickup.lng } : null} destination={destination ? { latitude: destination.lat, longitude: destination.lng } : null} route={route} onPress={(point) => assign({ name: mode === "pickup" ? "Map-selected pickup" : "Map-selected destination", lat: point.latitude, lng: point.longitude })} />
    <View style={styles.row}><TextInput style={[styles.input, { flex: 1 }]} value={search} onChangeText={setSearch} placeholder="Search street, place or landmark" returnKeyType="search" onSubmitEditing={searchPlace} /><Pressable style={styles.searchButton} onPress={searchPlace} disabled={busy}><Text style={styles.searchText}>Search</Text></Pressable></View>
    <Pressable onPress={useCurrentLocation}><Text style={styles.link}>◎  Use my current location for {mode}</Text></Pressable>
    <View style={styles.place}><Text style={styles.label}>PICKUP</Text><Text style={styles.placeName}>{pickup?.name ?? "Choose pickup location"}</Text></View>
    <View style={styles.place}><Text style={styles.label}>DESTINATION</Text><Text style={styles.placeName}>{destination?.name ?? "Choose destination"}</Text></View>
    <Text style={styles.section}>Choose a ride</Text>
    <View style={styles.categories}>{categories.map((item) => <Pressable key={item.rideCategory} style={[styles.category, category === item.rideCategory && styles.categoryOn]} onPress={() => { setCategory(item.rideCategory); setEstimate(null); }}><Text style={[styles.categoryName, category === item.rideCategory && styles.categoryNameOn]}>{item.rideCategory}</Text><Text style={styles.categorySub}>{item.description}</Text></Pressable>)}</View>
    <Pressable style={styles.secondary} disabled={busy} onPress={getEstimate}><Text style={styles.secondaryText}>{busy ? "Working…" : "Get server fare estimate"}</Text></Pressable>
    {estimate && <View style={styles.estimate}><Text style={styles.label}>SERVER ESTIMATE · {estimate.fare.distanceKm.toFixed(1)} KM · {estimate.durationMinutes} MIN</Text><Text style={styles.price}>PKR {estimate.fare.finalFare.toLocaleString()}</Text><Text style={styles.disclaimer}>Cash selected. Payment processing is not available in this app yet.</Text><Pressable style={styles.primary} disabled={busy} onPress={book}><Text style={styles.primaryText}>{busy ? "Requesting…" : "Confirm booking"}</Text></Pressable></View>}
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 20, paddingTop: 55, paddingBottom: 36, gap: 14 }, back: { color: "#1B554B", fontWeight: "800", fontSize: 16 }, title: { color: "#1B2822", fontSize: 30, fontWeight: "800" }, sub: { color: "#68766F", lineHeight: 20 }, modeRow: { flexDirection: "row", gap: 10 }, mode: { flex: 1, padding: 13, borderRadius: 13, backgroundColor: "white", borderWidth: 1, borderColor: "#DDE7E1", alignItems: "center" }, modeOn: { backgroundColor: "#E7F2EC", borderColor: "#1B554B" }, modeText: { color: "#64736C", fontWeight: "700" }, modeTextOn: { color: "#1B554B" }, row: { flexDirection: "row", gap: 8 }, input: { backgroundColor: "white", borderWidth: 1, borderColor: "#D9E4DE", borderRadius: 13, padding: 13 }, searchButton: { backgroundColor: "#1B554B", borderRadius: 13, justifyContent: "center", paddingHorizontal: 16 }, searchText: { color: "white", fontWeight: "800" }, link: { color: "#1B554B", fontWeight: "700", paddingVertical: 2 }, place: { backgroundColor: "white", borderRadius: 14, padding: 13, borderWidth: 1, borderColor: "#E1EAE5" }, label: { color: "#6F8C80", fontSize: 10, letterSpacing: 1.3, fontWeight: "800" }, placeName: { color: "#20332B", marginTop: 4, fontWeight: "700" }, section: { color: "#20332B", fontWeight: "800", fontSize: 18, marginTop: 4 }, categories: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, category: { width: "48%", backgroundColor: "white", borderWidth: 1, borderColor: "#DFE9E3", borderRadius: 14, padding: 12 }, categoryOn: { backgroundColor: "#E8F3EE", borderColor: "#1B554B" }, categoryName: { color: "#26362F", fontWeight: "800" }, categoryNameOn: { color: "#1B554B" }, categorySub: { color: "#78857F", fontSize: 11, marginTop: 4 }, secondary: { backgroundColor: "#DDEDE5", borderRadius: 14, padding: 15, alignItems: "center" }, secondaryText: { color: "#1B554B", fontWeight: "800" }, estimate: { backgroundColor: "white", padding: 17, borderRadius: 17, borderWidth: 1, borderColor: "#DDE8E1" }, price: { color: "#183D32", fontWeight: "900", fontSize: 30, marginTop: 7 }, disclaimer: { color: "#75817C", fontSize: 12, marginTop: 5 }, primary: { backgroundColor: "#1B554B", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 14 }, primaryText: { color: "white", fontWeight: "800" } });
