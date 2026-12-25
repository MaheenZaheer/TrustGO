import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord } from "@/lib/api/validation";

const ALLOWED_GENDERS = ["female", "male"] as const;

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    const { data, error } = await supabase
      .schema("public")
      .from("users")
      .select("id, full_name, email, phone, role, gender, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your passenger profile could not be loaded.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError(
        "PASSENGER_REQUIRED",
        "Your passenger profile could not be found.",
        403
      );
    }

    return apiPrivateSuccess({ profile: data });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/passenger/profile");
  }
}

export async function PUT(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }

    const gender =
      isRecord(body) && typeof body.gender === "string"
        ? body.gender.trim().toLowerCase()
        : "";
    if (!ALLOWED_GENDERS.some((allowed) => allowed === gender)) {
      throw new ApiError("INVALID_REQUEST", "Select a valid gender.", 400);
    }

    const { data, error } = await supabase
      .schema("public")
      .from("users")
      .update({ gender })
      .eq("id", user.id)
      .select("id, gender")
      .single();

    if (error || !data) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your passenger profile could not be saved.",
        500,
        error
      );
    }

    return apiPrivateSuccess({ profile: data });
  } catch (error) {
    return apiErrorResponse(error, "PUT /api/passenger/profile");
  }
}
