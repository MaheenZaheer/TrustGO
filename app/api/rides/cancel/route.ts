import { requirePassenger } from "@/lib/api/passenger";
import { canPassengerCancelRide } from "@/lib/api/ride-transitions";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import type { RideRecord } from "@/lib/rides";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }

    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "A valid booking is required.", 400);
    }
    const rideId = requireUuid(body.rideId, "booking");

    const { data: existingRide, error: lookupError } = await supabase
      .from("rides")
      .select("id, passenger_id, status")
      .eq("id", rideId)
      .maybeSingle();
    if (lookupError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The booking could not be cancelled.",
        500,
        lookupError
      );
    }
    if (!existingRide || existingRide.passenger_id !== user.id) {
      throw new ApiError(
        "BOOKING_NOT_FOUND",
        "This booking could not be found.",
        404
      );
    }
    if (!canPassengerCancelRide(existingRide.status)) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This booking can no longer be cancelled.",
        409
      );
    }

    const { data, error } = await supabase
      .from("rides")
      .update({
        status: "cancelled",
        cancellation_reason: "Cancelled by passenger",
      })
      .eq("id", rideId)
      .eq("passenger_id", user.id)
      .in("status", ["pending", "accepted"])
      .select("*")
      .maybeSingle();
    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The booking could not be cancelled.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This booking has changed and can no longer be cancelled.",
        409
      );
    }

    if (data.driver_id) {
      const { error: notifError } = await supabase
        .schema("public")
        .from("user_notifications")
        .insert({
          user_id: data.driver_id,
          ride_id: data.id,
          type: "ride_cancelled",
          title: "Ride Cancelled by Passenger",
          message: "The passenger cancelled this booking.",
        });
      if (notifError) {
        console.error(
          "[POST /api/rides/cancel] notification insert failed:",
          notifError
        );
      }
    }

    return apiSuccess({ booking: data as RideRecord });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/cancel");
  }
}
