import { createClient } from "@/lib/supabase/server";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { enforceRateLimit, getClientIp } from "@/lib/api/rate-limit";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    enforceRateLimit({
      key: "share:lookup",
      identifier: getClientIp(request),
      maxRequests: 30,
      windowMs: 60_000,
    });
    const { token } = await context.params;
    const cleanToken = token?.trim() ?? "";
    if (!cleanToken || cleanToken.length < 10 || cleanToken.length > 128) {
      throw new ApiError("INVALID_REQUEST", "Invalid journey share link.", 400);
    }

    const supabase = await createClient();
    const { data, error } = await supabase
      .schema("public")
      .rpc("get_shared_journey", { p_token: cleanToken });

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Shared journey details could not be loaded.",
        500,
        error
      );
    }

    const journey = Array.isArray(data) && data.length > 0 ? data[0] : null;
    if (!journey) {
      throw new ApiError(
        "BOOKING_NOT_FOUND",
        "This shared journey was not found or has expired.",
        404
      );
    }

    return apiSuccess({ journey });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/share/[token]");
  }
}
