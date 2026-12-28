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

    const rideId = requireUuid(body.rideId, "booking");
    const { lat, lng } = requireCoordinatePair(body.lat, body.lng, "SOS");
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) : "";

    const { data: ride, error: rideError } = await supabase
      .schema("public")
      .from("rides")
      .select("id, passenger_id, driver_id, status")
      .eq("id", rideId)
      .maybeSingle();

    if (rideError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your active ride could not be verified.",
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
    if (!["pending", "accepted", "ongoing"].includes(ride.status)) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "SOS can only be triggered during an active ride.",
        409
      );
    }

    const { data: incident, error: incidentError } = await supabase
      .schema("public")
      .from("sos_incidents")
      .insert({
        ride_id: rideId,
        user_id: user.id,
        triggered_by: user.id,
        trigger_role: profile.role,
        latitude: lat,
        longitude: lng,
        details: notes,
      })
      .select("id, ride_id, trigger_role, latitude, longitude, status, created_at")
      .single();

    if (incidentError || !incident) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "SOS alert could not be recorded. Call local emergency services directly if you are in immediate danger.",
        500,
        incidentError
      );
    }

    const { error: alertError } = await supabase
      .schema("public")
      .from("safety_alerts")
      .insert({
        ride_id: rideId,
        user_id: user.id,
        alert_type: "ride_sos",
        severity: "critical",
        details: notes || `SOS triggered by ${profile.role}`,
      });

    if (alertError) {
      console.error("[POST /api/safety/sos] safety_alert insert failed:", alertError);
    }

    const { error: notifError } = await supabase
      .schema("public")
      .from("notifications")
      .insert({
        user_id: user.id,
        ride_id: rideId,
        type: "sos",
        title: "SOS Alert Recorded",
        message:
          "Your SOS incident has been recorded for TrustGO safety administrators. If you are in immediate danger, call local emergency services.",
      });

    if (notifError) {
      console.error("[POST /api/safety/sos] notification insert failed:", notifError);
    }

    return apiPrivateSuccess(
      {
        incident,
        confirmed: true,
        notificationDelivered: !notifError,
      },
      201
    );
  } catch (error) {
    return apiErrorResponse(error, "POST /api/safety/sos");
  }
}
