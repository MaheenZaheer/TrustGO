import { AppleMaps, GoogleMaps } from "expo-maps";
import { Platform, StyleSheet, Text, View } from "react-native";

export type Point = { latitude: number; longitude: number };
type Props = {
  pickup?: Point | null;
  destination?: Point | null;
  driver?: Point | null;
  route?: Point[];
  onPress?: (point: Point) => void;
};

export function MapPanel({ pickup, destination, driver, route, onPress }: Props) {
  const coordinates = [pickup, destination, driver].filter((point): point is Point => Boolean(point));
  const center = coordinates[0];
  const markers = [
    ...(pickup ? [{ id: "pickup", coordinates: pickup, title: "Pickup" }] : []),
    ...(destination ? [{ id: "destination", coordinates: destination, title: "Destination" }] : []),
    ...(driver ? [{ id: "driver", coordinates: driver, title: "Your driver" }] : []),
  ];
  const polylines = route && route.length > 1
    ? [{ id: "route", coordinates: route, color: "#1B554B", width: 5 }]
    : [];
  const properties = {
    markers,
    polylines,
    cameraPosition: center ? { coordinates: center, zoom: 12 } : undefined,
    onMapClick: onPress
      ? (event: { coordinates: { latitude?: number; longitude?: number } }) => {
          const { latitude, longitude } = event.coordinates;
          if (typeof latitude === "number" && typeof longitude === "number") {
            onPress({ latitude, longitude });
          }
        }
      : undefined,
  };
  return (
    <View style={styles.map}>
      {Platform.OS === "ios" ? (
        <AppleMaps.View style={StyleSheet.absoluteFill} {...properties} />
      ) : Platform.OS === "android" ? (
        <GoogleMaps.View style={StyleSheet.absoluteFill} {...properties} />
      ) : (
        <View style={styles.fallback}><Text>Maps are available on Android and iOS.</Text></View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { height: 260, overflow: "hidden", borderRadius: 22, backgroundColor: "#e7f0eb" },
  fallback: { flex: 1, alignItems: "center", justifyContent: "center" },
});
