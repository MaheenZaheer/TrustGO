import { randomInt } from "node:crypto";
import { haversineDistanceKm, type GeoPoint } from "./geo";

export const ROUTE_DEVIATION_THRESHOLD_KM = 1.5;
export const UNUSUAL_STOP_RADIUS_KM = 0.08;
export const UNUSUAL_STOP_MINUTES = 5;

export function generateRidePin(): string {
  return String(randomInt(1000, 10000));
}

export function isValidRidePin(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{4}$/.test(value.trim());
}

/**
 * Shortest distance in km from a point P to the line segment AB
 * using equirectangular local projection around A-B.
 */
export function distanceToRouteCorridorKm(
  point: GeoPoint,
  pickup: GeoPoint,
  destination: GeoPoint
): number {
  const meanLatRad = (((pickup.lat + destination.lat) / 2) * Math.PI) / 180;
  const kmPerDegLat = 111.32;
  const kmPerDegLng = 111.32 * Math.cos(meanLatRad);

  const ax = 0;
  const ay = 0;
  const bx = (destination.lng - pickup.lng) * kmPerDegLng;
  const by = (destination.lat - pickup.lat) * kmPerDegLat;
  const px = (point.lng - pickup.lng) * kmPerDegLng;
  const py = (point.lat - pickup.lat) * kmPerDegLat;

  const abLenSq = bx * bx + by * by;
  if (abLenSq <= 1e-9) {
    return haversineDistanceKm(point.lat, point.lng, pickup.lat, pickup.lng);
  }

  const t = Math.max(0, Math.min(1, (px * bx + py * by) / abLenSq));
  const closestX = ax + t * bx;
  const closestY = ay + t * by;
  const dx = px - closestX;
  const dy = py - closestY;
  return Number(Math.sqrt(dx * dx + dy * dy).toFixed(2));
}

function distanceToPolylineKm(point: GeoPoint, route: GeoPoint[]): number {
  let distanceKm = Number.POSITIVE_INFINITY;
  for (let index = 1; index < route.length; index += 1) {
    distanceKm = Math.min(
      distanceKm,
      distanceToRouteCorridorKm(point, route[index - 1], route[index])
    );
  }
  return distanceKm;
}

export function evaluateJourneySafety(params: {
  current: GeoPoint;
  pickup: GeoPoint;
  destination: GeoPoint;
  routeCoordinates?: GeoPoint[];
  recentPoints: Array<{ lat: number; lng: number; created_at: string }>;
  nowMs?: number;
}): {
  routeDeviationKm: number;
  isRouteDeviation: boolean;
  isUnusualStop: boolean;
  stoppedMinutes: number;
} {
  const routeDeviationKm =
    params.routeCoordinates && params.routeCoordinates.length >= 2
      ? distanceToPolylineKm(params.current, params.routeCoordinates)
      : distanceToRouteCorridorKm(
          params.current,
          params.pickup,
          params.destination
        );
  const isRouteDeviation = routeDeviationKm > ROUTE_DEVIATION_THRESHOLD_KM;

  const nowMs = params.nowMs ?? Date.now();
  const cutoffMs = nowMs - UNUSUAL_STOP_MINUTES * 60_000;
  const pointsWithTimestamp = params.recentPoints
    .map((pt) => ({ pt, ts: Date.parse(pt.created_at) }))
    .filter((entry) => Number.isFinite(entry.ts) && entry.ts <= nowMs)
    .sort((a, b) => b.ts - a.ts);

  // Walk newest -> oldest while the vehicle stays within UNUSUAL_STOP_RADIUS_KM
  // so earlier movement in the 45-sample window does not hide a recent 5+ min stop.
  const stationaryStreak: Array<{ pt: { lat: number; lng: number; created_at: string }; ts: number }> = [];
  for (const entry of pointsWithTimestamp) {
    const distanceKm = haversineDistanceKm(
      params.current.lat,
      params.current.lng,
      entry.pt.lat,
      entry.pt.lng
    );
    if (distanceKm > UNUSUAL_STOP_RADIUS_KM) {
      break;
    }
    stationaryStreak.push(entry);
  }

  let isUnusualStop = false;
  let stoppedMinutes = 0;
  if (stationaryStreak.length >= 2) {
    const oldestStationary = stationaryStreak[stationaryStreak.length - 1];
    if (oldestStationary.ts <= cutoffMs) {
      isUnusualStop = true;
      stoppedMinutes = Math.floor((nowMs - oldestStationary.ts) / 60_000);
    }
  }

  return {
    routeDeviationKm,
    isRouteDeviation,
    isUnusualStop,
    stoppedMinutes,
  };
}
