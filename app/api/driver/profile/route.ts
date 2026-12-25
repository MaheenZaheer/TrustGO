import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord } from "@/lib/api/validation";

const ALLOWED_GENDERS = ["female", "male"] as const;

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    const [profileResult, vehicleResult, locationResult] = await Promise.all([
      supabase
        .schema("public")
        .from("users")
        .select("id, full_name, email, phone, role, gender, gender_verified, accept_male_passengers, is_active")
        .eq("id", user.id)
        .maybeSingle(),
      supabase
        .from("vehicles")
        .select("*")
        .eq("driver_id", user.id)
        .order("is_verified", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("driver_locations")
        .select("*")
        .eq("driver_id", user.id)
        .maybeSingle(),
    ]);

    if (process.env.NODE_ENV === "development") {
      console.info("[driver-profile] dashboard lookups", {
        authenticatedUserId: user.id,
        profile: {
          success: !profileResult.error && Boolean(profileResult.data),
          profileId: profileResult.data?.id ?? null,
          role: profileResult.data?.role ?? null,
          isActive: profileResult.data?.is_active ?? null,
          errorCode: profileResult.error?.code ?? null,
          errorMessage: profileResult.error?.message ?? null,
        },
        vehicle: {
          success: !vehicleResult.error,
          errorCode: vehicleResult.error?.code ?? null,
          errorMessage: vehicleResult.error?.message ?? null,
        },
        location: {
          success: !locationResult.error,
          errorCode: locationResult.error?.code ?? null,
          errorMessage: locationResult.error?.message ?? null,
        },
      });
    }

    if (profileResult.error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your driver profile could not be loaded.",
        500,
        profileResult.error
      );
    }
    if (!profileResult.data) {
      throw new ApiError(
        "DRIVER_REQUIRED",
        "Your driver profile could not be found.",
        403
      );
    }

    const issues = [];
    if (vehicleResult.error) {
      issues.push("Your vehicle details could not be loaded.");
    }
    if (locationResult.error) {
      issues.push("Your driver location could not be loaded.");
    }

    return apiSuccess({
      profile: profileResult.data,
      vehicle: vehicleResult.error ? null : vehicleResult.data,
      location: locationResult.error ? null : locationResult.data,
      issues,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/driver/profile");
  }
}

export async function PUT(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    const gender =
      typeof body.gender === "string"
        ? body.gender.trim().toLowerCase()
        : "";
    if (!ALLOWED_GENDERS.some((allowedGender) => allowedGender === gender)) {
      throw new ApiError("INVALID_REQUEST", "Select a valid gender.", 400);
    }
    const hasAcceptMale = Object.hasOwn(body, "acceptMalePassengers");
    if (hasAcceptMale && typeof body.acceptMalePassengers !== "boolean") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Male passenger permission must be true or false.",
        400
      );
    }

    const updatePayload: { gender: string; accept_male_passengers?: boolean } = {
      gender,
    };
    if (gender !== "female") {
      updatePayload.accept_male_passengers = false;
    } else if (hasAcceptMale) {
      updatePayload.accept_male_passengers = body.acceptMalePassengers as boolean;
    }

    const { data, error } = await supabase
      .from("users")
      .update(updatePayload)
      .eq("id", user.id)
      .select("id, gender, gender_verified, accept_male_passengers")
      .single();

    if (error || !data) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your driver profile could not be saved.",
        500,
        error
      );
    }

    return apiSuccess({ profile: data });
  } catch (error) {
    return apiErrorResponse(error, "PUT /api/driver/profile");
  }
}
