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

    const { data: existingPin, error: pinError } = await supabase
      .schema("public")
      .from("ride_pins")
      .select("pin_code, verified_at")
      .eq("ride_id", rideId)
      .eq("passenger_id", user.id)
      .maybeSingle();

    if (pinError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Ride PIN could not be loaded.",
        500,
        pinError
      );
    }

    if (existingPin) {
      return apiPrivateSuccess({
        pinCode: existingPin.pin_code,
        verifiedAt: existingPin.verified_at,
      });
    }

    const pinCode = generateRidePin();
    const { data: createdPin, error: createError } = await supabase
      .schema("public")
      .from("ride_pins")
      .insert({
        ride_id: rideId,
        passenger_id: user.id,
        pin_code: pinCode,
      })
      .select("pin_code, verified_at")
      .single();

    if (createError || !createdPin) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Ride PIN could not be created.",
        500,
        createError
      );
    }

    return apiPrivateSuccess({
      pinCode: createdPin.pin_code,
      verifiedAt: createdPin.verified_at,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/pin");
  }
}
