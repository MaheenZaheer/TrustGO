import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import type { RideRecord } from "@/lib/rides";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    const { data, error } = await supabase
      .from("rides")
      .select("*")
      .eq("passenger_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your bookings could not be loaded. Please try again.",
        500,
        error
      );
    }

    return apiSuccess({ rides: (data ?? []) as RideRecord[] });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides");
  }
}
