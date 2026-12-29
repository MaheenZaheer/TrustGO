import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { requireUuid } from "@/lib/api/validation";
import { sanitizePhoneForDisplay, type AssignedDriverDetails } from "@/lib/rides";

export async function GET(request: Request) {
  try {
    const { supabase } = await requirePassenger(request);
    const rideId = requireUuid(
      new URL(request.url).searchParams.get("rideId"),
      "booking"
    );
    const { data, error } = await supabase.rpc("get_ride_driver_details", {
      p_ride_id: rideId,
    });

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Assigned driver details are temporarily unavailable.",
        503,
        error
      );
    }

    const rawDriver =
      Array.isArray(data) && data.length > 0
        ? (data[0] as AssignedDriverDetails)
        : null;
    const driver = rawDriver
      ? {
          ...rawDriver,
          full_name:
            rawDriver.full_name && !rawDriver.full_name.includes("@")
              ? rawDriver.full_name
              : "Assigned driver",
          phone: sanitizePhoneForDisplay(rawDriver.phone),
        }
      : null;
    return apiSuccess({ driver });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/driver");
  }
}
