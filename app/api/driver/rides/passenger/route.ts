import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { requireUuid } from "@/lib/api/validation";
import { sanitizePhoneForDisplay, type AssignedPassengerDetails } from "@/lib/rides";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireDriver(request);
    const rideId = requireUuid(
      new URL(request.url).searchParams.get("rideId"),
      "booking"
    );
    const { data, error } = await supabase.rpc(
      "get_ride_passenger_details",
      { p_ride_id: rideId }
    );

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Passenger details are temporarily unavailable.",
        503,
        error
      );
    }

    const rawPassenger =
      Array.isArray(data) && data.length > 0
        ? (data[0] as AssignedPassengerDetails)
        : null;
    const passenger = rawPassenger
      ? {
          ...rawPassenger,
          phone: sanitizePhoneForDisplay(rawPassenger.phone),
        }
      : null;
    return apiSuccess({ passenger });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/driver/rides/passenger");
  }
}
