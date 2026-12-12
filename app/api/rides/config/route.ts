import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import {
  mergeFareConfigRows,
  type FareConfigRow,
} from "@/lib/pricing";

export async function GET(request: Request) {
  try {
    const { supabase } = await requirePassenger(request);
    const { data, error } = await supabase
      .from("ride_fare_configs")
      .select(
        "ride_category, ride_type, pricing_mode, base_fare, rate_per_km, description, sort_order, is_active"
      )
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    if (error) {
      throw new ApiError(
        "FARE_CONFIG_INVALID",
        "Ride pricing is temporarily unavailable.",
        503,
        error
      );
    }

    let categories;
    try {
      categories = mergeFareConfigRows(data as FareConfigRow[] | null);
    } catch (configError) {
      throw new ApiError(
        "FARE_CONFIG_INVALID",
        "Ride pricing is temporarily unavailable.",
        503,
        configError
      );
    }

    return apiSuccess({ categories });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/config");
  }
}
