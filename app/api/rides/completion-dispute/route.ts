import { requireAuthenticatedUser } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { isRecord, requireUuid } from "@/lib/api/validation";

export async function POST(request: Request) {
  try {
    const { supabase, user, profile } = await requireAuthenticatedUser(request);
    if (profile.role !== "passenger" && profile.role !== "driver") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Only ride participants can dispute a completion request.",
        403
      );
    }

    enforceRateLimit({
      key: "rides:completion-dispute",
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
    const reason =
      typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";

    const { data, error } = await supabase.rpc("dispute_ride_completion", {
      p_ride_id: rideId,
      p_reason: reason,
    });

    if (error) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Completion dispute could not be submitted. A pending completion request is required.",
        409,
        error
      );
    }

    return apiSuccess({ dispute: data });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/completion-dispute");
  }
}
