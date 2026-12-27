import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { requireUuid } from "@/lib/api/validation";
import type { AssignedDriverLocation } from "@/lib/rides";

export async function GET(request: Request) {
  try {
    const { supabase } = await requirePassenger(request);
    const rideId = requireUuid(
      new URL(request.url).searchParams.get("rideId"),
      "booking"
    );
    const { data, error } = await supabase.rpc("get_active_ride_driver_location", {
      p_ride_id: rideId,
    });

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your assigned driver location is temporarily unavailable.",
        503,
        error
      );
    }

    const location =
      Array.isArray(data) && data.length > 0
        ? (data[0] as AssignedDriverLocation)
        : null;
    return apiPrivateSuccess({ location });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/driver/location");
  }
}
