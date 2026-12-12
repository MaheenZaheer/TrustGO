import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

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

    const { data: ride, error: rideError } = await supabase
      .from("rides")
      .select("id")
      .eq("id", rideId)
      .eq("status", "pending")
      .is("driver_id", null)
      .maybeSingle();
    if (rideError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "This booking could not be verified.",
        500,
        rideError
      );
    }
    if (!ride) {
      throw new ApiError(
        "BOOKING_NOT_FOUND",
        "This booking is no longer available.",
        404
      );
    }

    const { error } = await supabase
      .from("ride_driver_rejections")
      .insert({ ride_id: rideId, driver_id: user.id });
    if (error && error.code !== "23505") {
      throw new ApiError(
        "INTERNAL_ERROR",
        "This booking could not be dismissed.",
        500,
        error
      );
    }

    return apiSuccess({ rejected: true });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/driver/rides/reject");
  }
}
