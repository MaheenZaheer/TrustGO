import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import type { RideRecord } from "@/lib/rides";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    const [
      pendingResult,
      assignedResult,
      earningsResult,
      rejectionsResult,
    ] = await Promise.all([
      supabase
        .from("rides")
        .select("*")
        .eq("status", "pending")
        .is("driver_id", null)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("rides")
        .select("*")
        .eq("driver_id", user.id)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase.rpc("get_driver_earnings_summary"),
      supabase
        .from("ride_driver_rejections")
        .select("ride_id")
        .eq("driver_id", user.id),
    ]);

    if (
      pendingResult.error ||
      assignedResult.error ||
      earningsResult.error ||
      rejectionsResult.error
    ) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Driver bookings could not be loaded. Please try again.",
        500,
        {
          pending: pendingResult.error,
          assigned: assignedResult.error,
          earnings: earningsResult.error,
          rejections: rejectionsResult.error,
        }
      );
    }

    const earnings = Array.isArray(earningsResult.data)
      ? earningsResult.data[0] ?? null
      : earningsResult.data;
    const rejectedRideIds = new Set(
      (rejectionsResult.data ?? []).map(({ ride_id }) => ride_id)
    );

    return apiSuccess({
      pendingRides: (pendingResult.data ?? []).filter(
        ({ id }) => !rejectedRideIds.has(id)
      ) as RideRecord[],
      myRides: (assignedResult.data ?? []) as RideRecord[],
      earnings,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/driver/rides");
  }
}
