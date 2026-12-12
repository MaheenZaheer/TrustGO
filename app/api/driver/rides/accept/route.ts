import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import {
  isDriverLocationEligible,
  isVehicleEligibleForRide,
} from "@/lib/driver-eligibility";
import type { RideRecord } from "@/lib/rides";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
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
    const vehicleId = requireUuid(body.vehicleId, "vehicle");

    const [rideResult, locationResult, vehicleResult, profileResult] =
      await Promise.all([
        supabase
          .from("rides")
          .select("id, ride_category, ride_type")
          .eq("id", rideId)
          .eq("status", "pending")
          .is("driver_id", null)
          .maybeSingle(),
        supabase
          .from("driver_locations")
          .select("is_online, is_available, updated_at")
          .eq("driver_id", user.id)
          .maybeSingle(),
        supabase
          .from("vehicles")
          .select("id, vehicle_type, is_verified")
          .eq("id", vehicleId)
          .eq("driver_id", user.id)
          .maybeSingle(),
        supabase
          .from("users")
          .select("gender, gender_verified")
          .eq("id", user.id)
          .maybeSingle(),
      ]);

    const lookupError =
      rideResult.error ||
      locationResult.error ||
      vehicleResult.error ||
      profileResult.error;
    if (lookupError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your eligibility for this booking could not be verified.",
        500,
        lookupError
      );
    }

    const ride = rideResult.data;
    if (!ride) {
      throw new ApiError(
        "BOOKING_NOT_FOUND",
        "This booking is no longer available.",
        404
      );
    }

    const location = locationResult.data;
    if (!isDriverLocationEligible(location)) {
      throw new ApiError(
        "DRIVER_REQUIRED",
        "Go online with a recent GPS location before accepting a booking.",
        409
      );
    }

    const vehicle = vehicleResult.data;
    if (!vehicle?.is_verified) {
      throw new ApiError(
        "DRIVER_REQUIRED",
        "A verified vehicle is required to accept bookings.",
        403
      );
    }
    const category = String(ride.ride_category ?? ride.ride_type ?? "")
      .trim()
      .toLowerCase();
    if (
      !isVehicleEligibleForRide(
        category,
        vehicle.vehicle_type ?? null,
        vehicle.is_verified,
        profileResult.data?.gender ?? null,
        profileResult.data?.gender_verified === true
      )
    ) {
      throw new ApiError(
        "DRIVER_REQUIRED",
        "Your vehicle or driver verification does not match this ride category.",
        403
      );
    }

    const { data, error } = await supabase
      .from("rides")
      .update({
        driver_id: user.id,
        vehicle_id: vehicleId,
        status: "accepted",
      })
      .eq("id", rideId)
      .eq("status", "pending")
      .is("driver_id", null)
      .select("*")
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This booking could not be accepted. Check your eligibility and try again.",
        409,
        error
      );
    }
    if (!data) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This booking was already accepted or is no longer available.",
        409
      );
    }

    return apiSuccess({ booking: data as RideRecord });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/driver/rides/accept");
  }
}
