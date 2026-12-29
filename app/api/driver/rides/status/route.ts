import { requireDriver } from "@/lib/api/driver";
import { canDriverTransitionRide } from "@/lib/api/ride-transitions";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { isRecord, requireUuid } from "@/lib/api/validation";
import { isValidRidePin } from "@/lib/safety";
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
    enforceRateLimit({
      key: "driver:rides:status",
      identifier: user.id,
      maxRequests: 20,
      windowMs: 60_000,
    });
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

    if (nextStatus === "completed") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Drivers must request destination completion and wait for passenger confirmation.",
        409
      );
    }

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

    if (current.status === "accepted" && nextStatus === "ongoing") {
      if (!isValidRidePin(body.pin)) {
        throw new ApiError(
          "INVALID_REQUEST",
          "Enter the passenger's 4-digit Ride PIN to start the ride.",
          400
        );
      }

      const { data: pinVerified, error: pinError } = await supabase
        .schema("public")
        .rpc("verify_ride_pin", {
          p_ride_id: rideId,
          p_pin: body.pin.trim(),
        });

      if (pinError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Ride PIN verification is temporarily unavailable.",
          503,
          pinError
        );
      }
      if (pinVerified !== true) {
        throw new ApiError(
          "INVALID_REQUEST",
          "Incorrect Ride PIN. Ask the passenger for their 4-digit PIN.",
          403
        );
      }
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
      const errorMessage = String(error.message ?? "").toLowerCase();
      if (
        errorMessage.includes("photo match") ||
        errorMessage.includes("live photo")
      ) {
        throw new ApiError(
          "BOOKING_CONFLICT",
          "Both participants must upload a live photo and approve each other before starting this female ride.",
          409,
          error
        );
      }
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

    const notifTitle = nextStatus === "ongoing"
      ? "Ride Started"
      : "Ride Cancelled by Driver";
    const notifMessage = nextStatus === "ongoing"
      ? "Your Ride PIN was verified and your journey is now in progress."
      : "Your driver cancelled the ride. You can book another ride anytime.";

    const { error: notifError } = await supabase
      .schema("public")
      .from("user_notifications")
      .insert({
        user_id: data.passenger_id,
        ride_id: data.id,
        type: `ride_${nextStatus}`,
        title: notifTitle,
        message: notifMessage,
      });
    if (notifError) {
      console.error("[PATCH /api/driver/rides/status] notification insert failed:", notifError);
    }

    return apiSuccess({ booking: data as RideRecord });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/driver/rides/status");
  }
}
