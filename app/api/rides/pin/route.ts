import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { requireUuid } from "@/lib/api/validation";
import { generateRidePin } from "@/lib/safety";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    const rideId = requireUuid(
      new URL(request.url).searchParams.get("rideId"),
      "booking"
    );

    const { data: ride, error: rideError } = await supabase
      .schema("public")
      .from("rides")
      .select("id, passenger_id, status")
      .eq("id", rideId)
      .eq("passenger_id", user.id)
      .maybeSingle();

    if (rideError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Ride PIN could not be loaded.",
        500,
        rideError
      );
    }
    if (!ride) {
      throw new ApiError("BOOKING_NOT_FOUND", "This booking was not found.", 404);
    }

    if (ride.status !== "pending" && ride.status !== "accepted") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "A Ride PIN is only available for an active booking.",
        409
      );
    }

    const pinCode = generateRidePin();
    const { data: createdPin, error: createError } = await supabase
      .schema("public")
      .rpc("create_ride_pin", {
        p_ride_id: rideId,
        p_pin: pinCode,
      });

    if (createError?.code === "55P03") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Ride PIN changes are temporarily locked after repeated incorrect attempts. Please wait 15 minutes.",
        429,
        createError
      );
    }
    if (createError?.code === "55000") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This Ride PIN has already been verified.",
        409,
        createError
      );
    }
    if (createError || createdPin !== true) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Ride PIN could not be created.",
        500,
        createError
      );
    }

    return apiPrivateSuccess({
      pinCode,
      verifiedAt: null,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/pin");
  }
}
