import { requireDriver } from "@/lib/api/driver";
import { canDriverTransitionRide } from "@/lib/api/ride-transitions";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import type { RideRecord } from "@/lib/rides";
import type { RideStatus } from "@/lib/pricing";

type DriverRideStatus = Extract<RideStatus, "ongoing" | "completed" | "cancelled">;

const DRIVER_STATUSES: DriverRideStatus[] = [
  "ongoing",
  "completed",
  "cancelled",
];

export async function PATCH(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "A valid booking update is required.", 400);
    }
    const rideId = requireUuid(body.rideId, "booking");
    if (
      typeof body.status !== "string" ||
      !DRIVER_STATUSES.includes(body.status as DriverRideStatus)
    ) {
      throw new ApiError("INVALID_REQUEST", "Select a valid booking status.", 400);
    }
    const nextStatus = body.status as DriverRideStatus;

    const { data: current, error: lookupError } = await supabase
      .from("rides")
      .select("id, status")
      .eq("id", rideId)
      .eq("driver_id", user.id)
      .maybeSingle();
    if (lookupError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The booking status could not be verified.",
        500,
        lookupError
      );
    }
    if (!current) {
      throw new ApiError("BOOKING_NOT_FOUND", "This booking could not be found.", 404);
    }

    if (!canDriverTransitionRide(current.status, nextStatus)) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This booking cannot transition to the selected status.",
        409
      );
    }

    const { data, error } = await supabase
      .from("rides")
      .update({
        status: nextStatus,
        ...(nextStatus === "cancelled"
          ? { cancellation_reason: "Cancelled by driver" }
          : {}),
      })
      .eq("id", rideId)
      .eq("driver_id", user.id)
      .eq("status", current.status)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "The booking status could not be updated.",
        409,
        error
      );
    }
    if (!data) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This booking changed before the update completed.",
        409
      );
    }

    return apiSuccess({ booking: data as RideRecord });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/driver/rides/status");
  }
}
