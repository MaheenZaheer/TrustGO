import { isRecord } from "@/lib/api/validation";

export type RouteMetrics = {
  distanceKm: number;
  durationMinutes: number;
  routeCoordinates: Array<[number, number]>;
};

function isRouteCoordinates(value: unknown): value is Array<[number, number]> {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= 10_000 &&
    value.every(
      (coordinate) =>
        Array.isArray(coordinate) &&
        coordinate.length >= 2 &&
        typeof coordinate[0] === "number" &&
        Number.isFinite(coordinate[0]) &&
        coordinate[0] >= -180 &&
        coordinate[0] <= 180 &&
        typeof coordinate[1] === "number" &&
        Number.isFinite(coordinate[1]) &&
        coordinate[1] >= -90 &&
        coordinate[1] <= 90
    )
  );
}

export async function computeAuthoritativeRouteMetrics(
  pickupLat: number,
  pickupLng: number,
  destinationLat: number,
  destinationLng: number
): Promise<RouteMetrics> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${pickupLng},${pickupLat};${destinationLng},${destinationLat}` +
      "?overview=full&geometries=geojson";
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`Route provider returned HTTP ${response.status}.`);
    }

    const payload: unknown = await response.json();
    if (
      !isRecord(payload) ||
      payload.code !== "Ok" ||
      !Array.isArray(payload.routes)
    ) {
      throw new Error("Route provider returned an invalid route response.");
    }
    const route = payload.routes[0];
    const geometry = isRecord(route) ? route.geometry : null;
    if (
      !isRecord(route) ||
      typeof route.distance !== "number" ||
      !Number.isFinite(route.distance) ||
      route.distance <= 0 ||
      typeof route.duration !== "number" ||
      !Number.isFinite(route.duration) ||
      route.duration <= 0 ||
      !isRecord(geometry) ||
      !isRouteCoordinates(geometry.coordinates)
    ) {
      throw new Error("Route provider returned invalid route metrics.");
    }
    return {
      distanceKm: route.distance / 1000,
      durationMinutes: Math.max(1, Math.ceil(route.duration / 60)),
      routeCoordinates: geometry.coordinates,
    };
  } finally {
    clearTimeout(timer);
  }
}
