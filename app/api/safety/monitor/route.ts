import { requireAuthenticatedUser } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import {
  isRecord,
  requireCoordinatePair,
  requireFiniteNumber,
  requireUuid,
} from "@/lib/api/validation";
import type { GeoPoint } from "@/lib/geo";
import { evaluateJourneySafety } from "@/lib/safety";
import { formatSafetyAlertDetails } from "@/lib/live-photo-verification";

function readRouteCoordinates(value: unknown): GeoPoint[] | undefined {
  if (value === null || value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length < 2 ||
    value.length > 10_000 ||
    !value.every(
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
  ) {
    throw new ApiError(
      "INTERNAL_ERROR",
      "The stored ride route could not be verified.",
      500
    );
  }

  const route: GeoPoint[] = [];
  for (const coordinate of value) {
    route.push({ lat: coordinate[1], lng: coordinate[0] });
  }
  return route;
}

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAuthenticatedUser(request);
    const rideId = requireUuid(
      new URL(request.url).searchParams.get("rideId"),
      "booking"
    );

    const { data, error } = await supabase
      .schema("public")
      .from("safety_alerts")
      .select("id, alert_type, severity, title, message, metadata, acknowledged_at, created_at")
      .eq("ride_id", rideId)
      .order("created_at", { ascending: false })
      .limit(25);

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Safety alerts could not be loaded.",
        500,
        error
      );
    }

    const alerts = ((data ?? []) as Array<{
      id: string;
      alert_type: string;
      severity: string;
      title: string;
      message: string | null;
      metadata: Record<string, unknown>;
      acknowledged_at: string | null;
      created_at: string;
    }>).map((row) => ({
      ...row,
      details: formatSafetyAlertDetails(row.metadata ?? row.message ?? row.title),
      acknowledged: row.acknowledged_at !== null,
    }));

    return apiPrivateSuccess({ alerts });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/safety/monitor");
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireAuthenticatedUser(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Valid location details are required.", 400);
    }

    const rideId = requireUuid(body.rideId, "booking");
    const { lat, lng } = requireCoordinatePair(body.lat, body.lng, "journey");
    const accuracy = requireFiniteNumber(body.accuracy, "GPS accuracy");
    if (accuracy < 0 || accuracy > 250) {
      throw new ApiError(
        "INVALID_REQUEST",
        "GPS accuracy must be between 0 and 250 meters.",
        400
      );
    }
    if (typeof body.capturedAt !== "string") {
      throw new ApiError("INVALID_REQUEST", "A GPS capture time is required.", 400);
    }
    const capturedAtMs = Date.parse(body.capturedAt);
    const captureAgeMs = Date.now() - capturedAtMs;
    if (
      !Number.isFinite(capturedAtMs) ||
      captureAgeMs < -15_000 ||
      captureAgeMs > 45_000
    ) {
      throw new ApiError(
        "INVALID_REQUEST",
        "The GPS fix is stale or has an invalid timestamp. Wait for a fresh location.",
        400
      );
    }

    const { data: ride, error: rideError } = await supabase
      .schema("public")
      .from("rides")
      .select(
        "id, passenger_id, driver_id, status, pickup_latitude, pickup_longitude, destination_latitude, destination_longitude, route_coordinates"
      )
      .eq("id", rideId)
      .maybeSingle();

    if (rideError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Journey monitoring could not verify your ride.",
        500,
        rideError
      );
    }
    if (
      !ride ||
      (ride.passenger_id !== user.id && ride.driver_id !== user.id)
    ) {
      throw new ApiError("BOOKING_NOT_FOUND", "Active ride not found.", 404);
    }
    if (ride.driver_id !== user.id) {
      throw new ApiError(
        "DRIVER_REQUIRED",
        "Journey location updates must come from the assigned driver.",
        403
      );
    }
    if (ride.status !== "ongoing" && ride.status !== "accepted") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Journey monitoring is only active for accepted or ongoing rides.",
        409
      );
    }

    const { error: pointError } = await supabase
      .schema("public")
      .from("ride_location_points")
      .insert({
        ride_id: rideId,
        recorded_by: user.id,
        latitude: lat,
        longitude: lng,
      });

    if (pointError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Location point could not be recorded.",
        500,
        pointError
      );
    }

    const { data: recentPoints, error: recentError } = await supabase
      .schema("public")
      .from("ride_location_points")
      .select("latitude, longitude, created_at")
      .eq("ride_id", rideId)
      .order("created_at", { ascending: false })
      // 45 ten-second samples cover the full five-minute unusual-stop window.
      .limit(45);

    if (recentError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Recent journey points could not be evaluated.",
        500,
        recentError
      );
    }

    const evaluation = evaluateJourneySafety({
      current: { lat, lng },
      pickup: { lat: ride.pickup_latitude, lng: ride.pickup_longitude },
      destination: {
        lat: ride.destination_latitude,
        lng: ride.destination_longitude,
      },
      routeCoordinates: readRouteCoordinates(ride.route_coordinates),
      recentPoints: (recentPoints ?? []).map((pt) => ({
        lat: pt.latitude,
        lng: pt.longitude,
        created_at: pt.created_at,
      })),
    });

    const createdAlerts: Array<{ alert_type: string; details: string }> = [];

    // safety_alerts has no acknowledged boolean. A null acknowledged_at is still open.
    async function hasOpenAlert(alertType: "route_deviation" | "unusual_stop") {
      const { data: openAlert, error: openAlertError } = await supabase
        .schema("public")
        .from("safety_alerts")
        .select("id")
        .eq("ride_id", rideId)
        .eq("alert_type", alertType)
        .is("acknowledged_at", null)
        .limit(1)
        .maybeSingle();
      if (openAlertError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Existing safety alerts could not be checked.",
          500,
          openAlertError
        );
      }
      return Boolean(openAlert);
    }

    if (ride.status === "ongoing" && evaluation.isRouteDeviation) {
      if (!(await hasOpenAlert("route_deviation"))) {
        const details = `Route deviation detected: ${evaluation.routeDeviationKm} km from expected corridor.`;
        const { error: devErr } = await supabase
          .schema("public")
          .from("safety_alerts")
          .insert({
            ride_id: rideId,
            user_id: user.id,
            alert_type: "route_deviation",
            severity: "warning",
            title: "Route Deviation Alert",
            message: details,
            metadata: { message: details, latitude: lat, longitude: lng },
          });
        if (!devErr) {
          createdAlerts.push({ alert_type: "route_deviation", details });
          await supabase.schema("public").from("user_notifications").insert({
            user_id: ride.passenger_id,
            ride_id: rideId,
            type: "route_deviation",
            title: "Route Deviation Alert",
            message: details,
          });
        }
      }
    }

    if (ride.status === "ongoing" && evaluation.isUnusualStop) {
      if (!(await hasOpenAlert("unusual_stop"))) {
        const details = `Unusual stop detected: stationary for ${evaluation.stoppedMinutes} minutes.`;
        const { error: stopErr } = await supabase
          .schema("public")
          .from("safety_alerts")
          .insert({
            ride_id: rideId,
            user_id: user.id,
            alert_type: "unusual_stop",
            severity: "warning",
            title: "Unusual Stop Alert",
            message: details,
            metadata: { message: details, latitude: lat, longitude: lng },
          });
        if (!stopErr) {
          createdAlerts.push({ alert_type: "unusual_stop", details });
          await supabase.schema("public").from("user_notifications").insert({
            user_id: ride.passenger_id,
            ride_id: rideId,
            type: "unusual_stop",
            title: "Unusual Stop Alert",
            message: details,
          });
        }
      }
    }

    return apiPrivateSuccess({
      evaluation,
      createdAlerts,
    });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/safety/monitor");
  }
}
