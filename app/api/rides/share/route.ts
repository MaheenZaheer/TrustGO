import { randomBytes } from "node:crypto";
import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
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

    const { data: ride, error: lookupError } = await supabase
      .schema("public")
      .from("rides")
      .select("id, share_token, status")
      .eq("id", rideId)
      .eq("passenger_id", user.id)
      .maybeSingle();

    if (lookupError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Journey share link could not be created.",
        500,
        lookupError
      );
    }
    if (!ride) {
      throw new ApiError("BOOKING_NOT_FOUND", "This booking was not found.", 404);
    }

    if (ride.share_token) {
      return apiPrivateSuccess({ shareToken: ride.share_token });
    }

    const shareToken = randomBytes(18).toString("base64url");
    const { data: updated, error: updateError } = await supabase
      .schema("public")
      .from("rides")
      .update({ share_token: shareToken })
      .eq("id", rideId)
      .eq("passenger_id", user.id)
      .select("share_token")
      .single();

    if (updateError || !updated?.share_token) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Journey share link could not be created.",
        500,
        updateError
      );
    }

    return apiPrivateSuccess({ shareToken: updated.share_token });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/share");
  }
}
