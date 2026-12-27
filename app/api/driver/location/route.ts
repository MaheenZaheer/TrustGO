import { requireDriver } from "@/lib/api/driver";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import { isRecord, requireCoordinatePair } from "@/lib/api/validation";

export async function PUT(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (
      !isRecord(body) ||
      typeof body.online !== "boolean" ||
      typeof body.available !== "boolean"
    ) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Valid driver availability details are required.",
        400
      );
    }

    if (body.available && !body.online) {
      throw new ApiError(
        "INVALID_REQUEST",
        "An offline driver cannot be marked available.",
        400
      );
    }

    const hasLat = Object.hasOwn(body, "lat");
    const hasLng = Object.hasOwn(body, "lng");
    if (hasLat !== hasLng) {
      throw new ApiError("INVALID_REQUEST", "Both GPS coordinates are required.", 400);
    }

    if (!hasLat) {
      if (body.online) {
        throw new ApiError(
          "INVALID_REQUEST",
          "Current GPS coordinates are required to go online.",
          400
        );
      }

      const { data, error } = await supabase
        .from("driver_locations")
        .update({
          is_online: false,
          is_available: false,
          updated_at: new Date().toISOString(),
        })
        .eq("driver_id", user.id)
        .select("*")
        .maybeSingle();
      if (error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your driver availability could not be updated.",
          500,
          error
        );
      }
      return apiPrivateSuccess({ location: data });
    }

    const { lat, lng } = requireCoordinatePair(body.lat, body.lng, "driver");
    if (body.online) {
      const { data: approvedApplication, error: applicationError } =
        await supabase
          .schema("public")
          .from("driver_verification_applications")
          .select("vehicle_id")
          .eq("driver_id", user.id)
          .eq("status", "approved")
          .maybeSingle();
      if (applicationError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your driver verification could not be checked.",
          500,
          applicationError
        );
      }
      if (!approvedApplication) {
        throw new ApiError(
          "DRIVER_REQUIRED",
          "An approved driver verification application is required to go online.",
          403
        );
      }

      const { data: verifiedVehicle, error: vehicleError } = await supabase
        .schema("public")
        .from("vehicles")
        .select("id")
        .eq("driver_id", user.id)
        .eq("id", approvedApplication.vehicle_id)
        .eq("is_verified", true)
        .limit(1)
        .maybeSingle();
      if (vehicleError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your driver eligibility could not be verified.",
          500,
          vehicleError
        );
      }
      if (!verifiedVehicle) {
        throw new ApiError(
          "DRIVER_REQUIRED",
          "A verified vehicle is required before you can go online.",
          403
        );
      }
    }

    if (body.available) {
      const { data: activeRide, error: activeRideError } = await supabase
        .from("rides")
        .select("id")
        .eq("driver_id", user.id)
        .in("status", ["accepted", "ongoing"])
        .limit(1)
        .maybeSingle();
      if (activeRideError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your driver availability could not be verified.",
          500,
          activeRideError
        );
      }
      if (activeRide) {
        throw new ApiError(
          "BOOKING_CONFLICT",
          "You cannot become available while a ride is in progress.",
          409
        );
      }
    }

    const { data, error } = await supabase
      .from("driver_locations")
      .upsert(
        {
          driver_id: user.id,
          latitude: lat,
          longitude: lng,
          is_online: body.online,
          is_available: body.available,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "driver_id" }
      )
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your driver location could not be updated.",
        500,
        error
      );
    }

    return apiPrivateSuccess({ location: data });
  } catch (error) {
    return apiErrorResponse(error, "PUT /api/driver/location");
  }
}
