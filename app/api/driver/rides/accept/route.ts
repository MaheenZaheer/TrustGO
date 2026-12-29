import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import {
  isDriverGenderMatchForRide,
  isDriverLocationEligible,
  isVehicleEligibleForRide,
} from "@/lib/driver-eligibility";
import type { RideRecord } from "@/lib/rides";

function mapAcceptRideTriggerError(error: unknown): {
  status: number;
  message: string;
} {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message ?? "").toLowerCase()
      : "";

  if (message.includes("driver identity documents")) {
    return {
      status: 403,
      message:
        "Your driver verification application must be approved before accepting rides.",
    };
  }
  if (message.includes("vehicle has not been verified")) {
    return {
      status: 403,
      message: "Your selected vehicle must be verified before accepting rides.",
    };
  }
  if (
    message.includes("gender preference") ||
    message.includes("gender matching") ||
    message.includes("female driver")
  ) {
    return {
      status: 403,
      message:
        "You are not eligible to accept this ride under gender matching rules.",
    };
  }
  if (message.includes("one active ride")) {
    return {
      status: 409,
      message:
        "You already have an active ride. Finish it before accepting another booking.",
    };
  }
  if (
    message.includes("no longer online") ||
    message.includes("current online")
  ) {
    return {
      status: 409,
      message:
        "Go online with a recent GPS location before accepting a booking.",
    };
  }
  if (message.includes("rejected booking")) {
    return {
      status: 409,
      message: "You have already dismissed this booking.",
    };
  }

  return {
    status: 409,
    message:
      "This booking could not be accepted. Check your eligibility and try again.",
  };
}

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

    const [rideResult, locationResult, vehicleResult, applicationResult, profileResult] =
      await Promise.all([
        supabase
          .from("rides")
          .select("id, passenger_id, ride_category, ride_type, driver_gender_preference")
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
          .schema("public")
          .from("driver_verification_applications")
          .select("id")
          .eq("driver_id", user.id)
          .eq("vehicle_id", vehicleId)
          .eq("status", "approved")
          .limit(1)
          .maybeSingle(),
        supabase
          .from("users")
          .select("gender, gender_verified, accept_male_passengers")
          .eq("id", user.id)
          .maybeSingle(),
      ]);

    const lookupError =
      rideResult.error ||
      locationResult.error ||
      vehicleResult.error ||
      applicationResult.error ||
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
    if (!vehicle?.is_verified || !applicationResult.data) {
      throw new ApiError(
        "DRIVER_REQUIRED",
        "An approved driver application and verified vehicle are required to accept bookings.",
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

    if (
      !isDriverGenderMatchForRide({
        driverGenderPreference: ride.driver_gender_preference ?? "either",
        rideCategory: ride.ride_category ?? ride.ride_type,
        driverGender: profileResult.data?.gender ?? null,
        driverGenderVerified: profileResult.data?.gender_verified === true,
        driverAcceptMalePassengers:
          profileResult.data?.accept_male_passengers === true,
      })
    ) {
      throw new ApiError(
        "DRIVER_REQUIRED",
        "You are not eligible to accept this ride under gender matching rules.",
        403
      );
    }

    if (ride.passenger_id) {
      const { data: genderMatches, error: genderCheckError } = await supabase
        .schema("public")
        .rpc("driver_matches_ride_gender", {
          p_passenger_id: ride.passenger_id,
          p_driver_id: user.id,
          p_ride_category: ride.ride_category ?? ride.ride_type,
          p_driver_gender_preference: ride.driver_gender_preference ?? "either",
        });

      if (genderCheckError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your gender-matching eligibility could not be verified.",
          500,
          genderCheckError
        );
      }
      if (genderMatches !== true) {
        throw new ApiError(
          "DRIVER_REQUIRED",
          "You are not eligible to accept this ride under gender matching rules.",
          403
        );
      }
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
      const mapped = mapAcceptRideTriggerError(error);
      throw new ApiError(
        mapped.status === 403 ? "DRIVER_REQUIRED" : "BOOKING_CONFLICT",
        mapped.message,
        mapped.status,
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

    if (data.passenger_id) {
      const { error: notifError } = await supabase
        .schema("public")
        .from("user_notifications")
        .insert({
          user_id: data.passenger_id,
          ride_id: data.id,
          type: "ride_accepted",
          title: "Driver Assigned",
          message:
            "A verified TrustGO driver has accepted your ride. Share your 4-digit Ride PIN when they arrive.",
        });
      if (notifError) {
        console.error(
          "[POST /api/driver/rides/accept] notification insert failed:",
          notifError
        );
      }
    }

    return apiSuccess({ booking: data as RideRecord });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/driver/rides/accept");
  }
}
