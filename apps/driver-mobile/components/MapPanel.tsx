import { AppleMaps, GoogleMaps } from "expo-maps";
import { Platform, StyleSheet, Text, View } from "react-native";
export type Point = { latitude: number; longitude: number };
export function MapPanel({ pickup, destination, route }: { pickup: Point; destination: Point; route?: Point[] }) {
  const polylines = route && route.length > 1 ? [{ id: "route", coordinates: route, color: "#1B554B", width: 5 }] : [];
  const properties = { markers: [{ id: "pickup", coordinates: pickup, title: "Pickup" }, { id: "destination", coordinates: destination, title: "Destination" }], polylines, cameraPosition: { coordinates: pickup, zoom: 12 } };
  return <View style={styles.map}>{Platform.OS === "ios" ? <AppleMaps.View style={StyleSheet.absoluteFill} {...properties} /> : Platform.OS === "android" ? <GoogleMaps.View style={StyleSheet.absoluteFill} {...properties} /> : <View style={styles.empty}><Text>Maps are available on Android and iOS.</Text></View>}</View>;
}
const styles = StyleSheet.create({ map: { height: 250, overflow: "hidden", borderRadius: 22, backgroundColor: "#e7f0eb" }, empty: { flex: 1, alignItems: "center", justifyContent: "center" } });
