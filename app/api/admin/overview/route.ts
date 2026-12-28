import { requireAdmin } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    const db = supabase.schema("public");
    const [
      passengers,
      drivers,
      totalRides,
      activeRides,
      completedRides,
      cancelledRides,
      approvedDrivers,
      pendingDriverApplications,
      rejectedDriverApplications,
    ] = await Promise.all([
      db.from("users").select("id", { count: "exact", head: true }).eq("role", "passenger"),
      db.from("users").select("id", { count: "exact", head: true }).eq("role", "driver"),
      db.from("rides").select("id", { count: "exact", head: true }),
      db.from("rides").select("id", { count: "exact", head: true }).in("status", ["accepted", "ongoing"]),
      db.from("rides").select("id", { count: "exact", head: true }).eq("status", "completed"),
      db.from("rides").select("id", { count: "exact", head: true }).eq("status", "cancelled"),
      db
        .from("driver_verification_applications")
        .select("id", { count: "exact", head: true })
        .eq("status", "approved"),
      db
        .from("driver_verification_applications")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      db
        .from("driver_verification_applications")
        .select("id", { count: "exact", head: true })
        .eq("status", "rejected"),
    ]);

    const failedQuery = [
      passengers,
      drivers,
      totalRides,
      activeRides,
      completedRides,
      cancelledRides,
      approvedDrivers,
      pendingDriverApplications,
      rejectedDriverApplications,
    ].find((result) => result.error);
    if (failedQuery?.error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Platform statistics could not be loaded.",
        500,
        failedQuery.error
      );
    }

    const [activeSosResult, unacknowledgedAlertsResult, openFraudReportsResult] =
      await Promise.all([
        db
          .from("sos_incidents")
          .select("id", { count: "exact", head: true })
          .eq("status", "active"),
        db
          .from("safety_alerts")
          .select("id", { count: "exact", head: true })
          .is("acknowledged_at", null),
        db
          .from("ride_photo_verifications")
          .select("ride_id", { count: "exact", head: true })
          .eq("mismatch_blocked", true)
          .is("admin_resolved_at", null),
      ]);

    return apiSuccess({
      passengers: passengers.count ?? 0,
      drivers: drivers.count ?? 0,
      totalRides: totalRides.count ?? 0,
      activeRides: activeRides.count ?? 0,
      completedRides: completedRides.count ?? 0,
      cancelledRides: cancelledRides.count ?? 0,
      approvedDrivers: approvedDrivers.count ?? 0,
      pendingDriverApplications: pendingDriverApplications.count ?? 0,
      rejectedDriverApplications: rejectedDriverApplications.count ?? 0,
      activeSosIncidents: activeSosResult.error ? 0 : activeSosResult.count ?? 0,
      unacknowledgedAlerts: unacknowledgedAlertsResult.error
        ? 0
        : unacknowledgedAlertsResult.count ?? 0,
      openFraudReports: openFraudReportsResult.error
        ? 0
        : openFraudReportsResult.count ?? 0,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/overview");
  }
}
