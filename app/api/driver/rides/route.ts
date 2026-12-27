import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import {
  isDriverGenderMatchForRide,
  isVehicleEligibleForRide,
} from "@/lib/driver-eligibility";
import type { RideRecord } from "@/lib/rides";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    const [
      driverProfileResult,
      approvedApplicationResult,
      pendingResult,
      assignedResult,
      earningsResult,
      rejectionsResult,
    ] = await Promise.all([
      supabase
        .schema("public")
        .from("users")
        .select("gender, gender_verified, accept_male_passengers")
        .eq("id", user.id)
        .maybeSingle(),
      supabase
        .schema("public")
        .from("driver_verification_applications")
        .select("vehicle_id")
        .eq("driver_id", user.id)
        .eq("status", "approved")
        .limit(1)
        .maybeSingle(),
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
      driverProfileResult.error ||
      approvedApplicationResult.error ||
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
          driverProfile: driverProfileResult.error,
          approvedApplication: approvedApplicationResult.error,
          pending: pendingResult.error,
          assigned: assignedResult.error,
          earnings: earningsResult.error,
          rejections: rejectionsResult.error,
        }
      );
    }

    let approvedVehicleType: string | null = null;
    let isApprovedDriver = false;
    if (approvedApplicationResult.data?.vehicle_id) {
      const { data: verifiedVehicle, error: vehicleError } = await supabase
        .schema("public")
        .from("vehicles")
        .select("id, vehicle_type")
        .eq("id", approvedApplicationResult.data.vehicle_id)
        .eq("driver_id", user.id)
        .eq("is_verified", true)
        .limit(1)
        .maybeSingle();

      if (vehicleError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Driver bookings could not be loaded. Please try again.",
          500,
          vehicleError
        );
      }
      isApprovedDriver = Boolean(verifiedVehicle);
      approvedVehicleType = verifiedVehicle?.vehicle_type ?? null;
    }

    const earnings = Array.isArray(earningsResult.data)
      ? earningsResult.data[0] ?? null
      : earningsResult.data;
    const rejectedRideIds = new Set(
      (rejectionsResult.data ?? []).map(({ ride_id }) => ride_id)
    );

    const driverGender = driverProfileResult.data?.gender ?? null;
    const driverGenderVerified =
      driverProfileResult.data?.gender_verified === true;
    const driverAcceptMalePassengers =
      driverProfileResult.data?.accept_male_passengers === true;

    return apiSuccess({
      pendingRides: isApprovedDriver
        ? ((pendingResult.data ?? []).filter(
            (ride) =>
              !rejectedRideIds.has(ride.id) &&
              isVehicleEligibleForRide(
                ride.ride_category ?? ride.ride_type ?? null,
                approvedVehicleType,
                true,
                driverGender,
                driverGenderVerified
              ) &&
              isDriverGenderMatchForRide({
                driverGenderPreference: ride.driver_gender_preference ?? "either",
                rideCategory: ride.ride_category ?? ride.ride_type,
                driverGender,
                driverGenderVerified,
                driverAcceptMalePassengers,
              })
          ) as RideRecord[])
        : [],
      myRides: (assignedResult.data ?? []) as RideRecord[],
      earnings,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/driver/rides");
  }
}
