import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { isRecord, requireUuid } from "@/lib/api/validation";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    enforceRateLimit({
      key: "driver:rides:completion-request",
      identifier: user.id,
      maxRequests: 10,
      windowMs: 60_000,
    });
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "A ride ID is required.", 400);
    }
    const rideId = requireUuid(body.rideId, "booking");
    const { data, error } = await supabase.rpc("request_ride_completion", {
      p_ride_id: rideId,
    });
    if (error) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Arrival could not be requested. Check that the ride is ongoing and your latest server-recorded GPS is within 300 meters of the destination.",
        409,
        error
      );
    }
    return apiSuccess({ completionRequest: data });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/driver/rides/completion-request");
  }
}
