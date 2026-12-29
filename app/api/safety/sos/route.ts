import { requireAuthenticatedUser } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import {
  isRecord,
  requireCoordinatePair,
  requireUuid,
} from "@/lib/api/validation";

export async function POST(request: Request) {
  try {
    const { supabase, user, profile } = await requireAuthenticatedUser(request);
    enforceRateLimit({
      key: "safety:sos",
      identifier: user.id,
      maxRequests: 5,
      windowMs: 60_000,
    });
    if (profile.role !== "passenger" && profile.role !== "driver") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Only ride participants can trigger an SOS alert.",
        403
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Valid SOS details are required.", 400);
    }

    const rideId =
      body.rideId === undefined || body.rideId === null || body.rideId === ""
        ? null
        : requireUuid(body.rideId, "booking");
    const hasLat = body.lat !== undefined && body.lat !== null;
    const hasLng = body.lng !== undefined && body.lng !== null;
    if (hasLat !== hasLng) {
      throw new ApiError("INVALID_REQUEST", "Both SOS coordinates are required when location is available.", 400);
    }
    const coordinates = hasLat
      ? requireCoordinatePair(body.lat, body.lng, "SOS")
      : { lat: null, lng: null };
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) : "";

    if (rideId) {
      const { data: ride, error: rideError } = await supabase
        .schema("public")
        .from("rides")
        .select("id, passenger_id, driver_id")
        .eq("id", rideId)
        .maybeSingle();

      if (rideError) {
        throw new ApiError("INTERNAL_ERROR", "Your ride could not be verified.", 500, rideError);
      }
      if (!ride || (ride.passenger_id !== user.id && ride.driver_id !== user.id)) {
        throw new ApiError("BOOKING_NOT_FOUND", "Ride not found.", 404);
      }
    }

    const { data: incident, error: incidentError } = await supabase
      .schema("public")
      .from("sos_incidents")
      .insert({
        ride_id: rideId,
        reporter_id: user.id,
        latitude: coordinates.lat,
        longitude: coordinates.lng,
        message: notes,
        status: "active",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select("id, ride_id, reporter_id, latitude, longitude, message, status, created_at")
      .single();

    if (incidentError || !incident) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "SOS alert could not be recorded. Call local emergency services directly if you are in immediate danger.",
        500,
        incidentError
      );
    }

    return apiPrivateSuccess(
      {
        incident,
        confirmed: true,
      },
      201
    );
  } catch (error) {
    return apiErrorResponse(error, "POST /api/safety/sos");
  }
}
