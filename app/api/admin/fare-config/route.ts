import { requireAdmin } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord } from "@/lib/api/validation";
import { DEFAULT_RIDE_CATEGORIES } from "@/lib/pricing";

const MAX_BASE_FARE = 100_000;
const MAX_RATE_PER_KM = 10_000;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    const { data, error } = await supabase
      .schema("public")
      .from("ride_fare_configs")
      .select(
        "ride_category, ride_type, pricing_mode, base_fare, rate_per_km, description, sort_order, is_active, updated_at"
      )
      .in(
        "ride_category",
        DEFAULT_RIDE_CATEGORIES.map(({ rideCategory }) => rideCategory)
      )
      .order("sort_order", { ascending: true });

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Fare configuration could not be loaded.",
        500,
        error
      );
    }

    return apiPrivateSuccess({ configurations: data ?? [] });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/fare-config");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }

    if (!isRecord(body) || typeof body.rideCategory !== "string") {
      throw new ApiError("INVALID_REQUEST", "Select a valid ride category.", 400);
    }

    const requestedRideCategory = body.rideCategory.trim().toLowerCase();
    const category = DEFAULT_RIDE_CATEGORIES.find(
      ({ rideCategory }) =>
        rideCategory.toLowerCase() === requestedRideCategory
    );
    if (!category) {
      throw new ApiError("INVALID_REQUEST", "Select a valid ride category.", 400);
    }

    const baseFare = body.baseFare;
    const ratePerKm = body.ratePerKm;
    if (
      typeof baseFare !== "number" ||
      !Number.isFinite(baseFare) ||
      baseFare < 0 ||
      baseFare > MAX_BASE_FARE ||
      typeof ratePerKm !== "number" ||
      !Number.isFinite(ratePerKm) ||
      ratePerKm < 0 ||
      ratePerKm > MAX_RATE_PER_KM
    ) {
      throw new ApiError(
        "INVALID_REQUEST",
        `Base fare must be 0–${MAX_BASE_FARE} PKR and per-kilometre fare 0–${MAX_RATE_PER_KM} PKR.`,
        400
      );
    }

    const { data, error } = await supabase
      .schema("public")
      .rpc("admin_update_ride_fare_config", {
        p_ride_category: category.rideCategory,
        p_base_fare: baseFare,
        p_rate_per_km: ratePerKm,
      });

    if (error || !data) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Fare configuration could not be saved.",
        500,
        error
      );
    }

    return apiPrivateSuccess({ configuration: data });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/admin/fare-config");
  }
}
