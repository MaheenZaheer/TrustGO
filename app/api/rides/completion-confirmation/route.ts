import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { isRecord, requireUuid } from "@/lib/api/validation";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    enforceRateLimit({
      key: "passenger:rides:completion-confirmation",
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
    const { data, error } = await supabase.rpc("confirm_ride_completion", {
      p_ride_id: rideId,
    });
    if (error) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "There is no pending arrival request for this ride, or the ride has already changed.",
        409,
        error
      );
    }
    return apiSuccess({ completion: data });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/completion-confirmation");
  }
}
