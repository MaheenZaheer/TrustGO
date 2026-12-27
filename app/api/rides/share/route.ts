import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

export async function POST(request: Request) {
  try {
    const { supabase } = await requirePassenger(request);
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

    const { data, error: createError } = await supabase
      .schema("public")
      .rpc("create_ride_share", {
        p_ride_id: rideId,
      });

    const share = Array.isArray(data) ? data[0] : data;
    if (createError || !share?.share_token || !share?.share_expires_at) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Journey share link could not be created.",
        500,
        createError
      );
    }

    return apiPrivateSuccess({
      shareToken: share.share_token,
      expiresAt: share.share_expires_at,
    });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/share");
  }
}

export async function DELETE(request: Request) {
  try {
    const { supabase } = await requirePassenger(request);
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
    const { data: revoked, error } = await supabase
      .schema("public")
      .rpc("revoke_ride_share", { p_ride_id: rideId });
    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Journey share link could not be revoked.",
        500,
        error
      );
    }
    if (revoked !== true) {
      throw new ApiError("BOOKING_NOT_FOUND", "This booking was not found.", 404);
    }

    return apiPrivateSuccess({ revoked: true });
  } catch (error) {
    return apiErrorResponse(error, "DELETE /api/rides/share");
  }
}
