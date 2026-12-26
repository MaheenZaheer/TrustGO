import { requireAuthenticatedUser } from "@/lib/api/auth";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireAuthenticatedUser(request);
    const { data, error } = await supabase
      .schema("public")
      .from("users")
      .select("id, full_name, email, phone, role, gender, gender_verified, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your account profile could not be loaded.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError(
        "PROFILE_REQUIRED",
        "Your TrustGO user profile is missing and needs attention. Please contact support.",
        403
      );
    }

    return apiPrivateSuccess({ profile: data });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/auth/me");
  }
}
