import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

const INCIDENT_STATUSES = ["active", "acknowledged", "resolved"] as const;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    const db = supabase.schema("public");
    const statusFilter =
      new URL(request.url).searchParams.get("status") ?? "all";

    if (
      statusFilter !== "all" &&
      !INCIDENT_STATUSES.includes(
        statusFilter as (typeof INCIDENT_STATUSES)[number]
      )
    ) {
      throw new ApiError("INVALID_REQUEST", "Invalid incident status filter.", 400);
    }

    let incidentsQuery = db
      .from("sos_incidents")
      .select(
        "id, ride_id, triggered_by, trigger_role, latitude, longitude, details, status, acknowledged_by, acknowledged_at, resolved_at, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(100);

    if (statusFilter !== "all") {
      incidentsQuery = incidentsQuery.eq("status", statusFilter);
    }

    const [incidentsResult, alertsResult] = await Promise.all([
      incidentsQuery,
      db
        .from("safety_alerts")
        .select(
          "id, ride_id, user_id, alert_type, severity, details, acknowledged_by, acknowledged_at, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

    if (incidentsResult.error || alertsResult.error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Safety incidents could not be loaded.",
        500,
        incidentsResult.error ?? alertsResult.error
      );
    }

    const incidents = incidentsResult.data ?? [];
    const alerts = ((alertsResult.data ?? []) as Array<{
      id: string;
      ride_id: string;
      alert_type: string;
      severity: string;
      details: string;
      acknowledged_by: string | null;
      acknowledged_at: string | null;
      created_at: string;
    }>).map((row) => ({
      ...row,
      acknowledged: row.acknowledged_at !== null,
    }));

    const alertRideIds = [
      ...new Set(
        alerts
          .map((item) => item.ride_id)
          .filter((id): id is string => typeof id === "string")
      ),
    ];
    const locationByRide = new Map<
      string,
      { latitude: number | null; longitude: number | null }
    >();
    if (alertRideIds.length > 0) {
      const { data: sosRows } = await db
        .from("sos_incidents")
        .select("ride_id, latitude, longitude, created_at")
        .in("ride_id", alertRideIds)
        .order("created_at", { ascending: false });
      for (const row of sosRows ?? []) {
        if (
          typeof row.ride_id === "string" &&
          row.latitude != null &&
          row.longitude != null &&
          !locationByRide.has(row.ride_id)
        ) {
          locationByRide.set(row.ride_id, {
            latitude: row.latitude,
            longitude: row.longitude,
          });
        }
      }
      const missingRideIds = alertRideIds.filter(
        (id) => !locationByRide.has(id)
      );
      if (missingRideIds.length > 0) {
        const { data: pointRows } = await db
          .from("ride_location_points")
          .select("ride_id, latitude, longitude, created_at")
          .in("ride_id", missingRideIds)
          .order("created_at", { ascending: false });
        for (const row of pointRows ?? []) {
          if (
            typeof row.ride_id === "string" &&
            row.latitude != null &&
            row.longitude != null &&
            !locationByRide.has(row.ride_id)
          ) {
            locationByRide.set(row.ride_id, {
              latitude: row.latitude,
              longitude: row.longitude,
            });
          }
        }
      }
    }

    const userIds = [
      ...new Set(
        incidents
          .map((item) => item.triggered_by)
          .filter((id): id is string => typeof id === "string")
      ),
    ];
    let usersById = new Map<string, { full_name: string | null; phone: string | null }>();
    if (userIds.length > 0) {
      const { data: users } = await db
        .from("users")
        .select("id, full_name, phone")
        .in("id", userIds);
      usersById = new Map(
        (users ?? []).map((u) => [u.id, { full_name: u.full_name, phone: u.phone }])
      );
    }

    return apiPrivateSuccess({
      incidents: incidents.map((item) => ({
        ...item,
        notes: item.details ?? null,
        resolution_notes: null,
        triggeredByName: usersById.get(item.triggered_by)?.full_name ?? "Unknown",
        triggeredByPhone: usersById.get(item.triggered_by)?.phone ?? "",
      })),
      alerts: alerts.map((item) => ({
        ...item,
        acknowledged: item.acknowledged_at !== null,
        latitude: locationByRide.get(item.ride_id)?.latitude ?? null,
        longitude: locationByRide.get(item.ride_id)?.longitude ?? null,
      })),
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/safety");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, user } = await requireAdmin(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Invalid safety update.", 400);
    }

    const kind = body.kind;
    if (kind === "alert") {
      const alertId = requireUuid(body.alertId, "alert ID");
      const { data, error } = await supabase
        .schema("public")
        .from("safety_alerts")
        .update({
          acknowledged_by: user.id,
          acknowledged_at: new Date().toISOString(),
        })
        .eq("id", alertId)
        .select("id, acknowledged_by, acknowledged_at")
        .maybeSingle();

      if (error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Safety alert could not be acknowledged.",
          500,
          error
        );
      }
      if (!data) {
        throw new ApiError("INVALID_REQUEST", "Safety alert not found.", 404);
      }

      await recordAdminAuditLog(
        supabase,
        user.id,
        "acknowledge_safety_alert",
        "safety_alert",
        alertId
      );
      return apiPrivateSuccess({
        alert: { ...data, acknowledged: data.acknowledged_at !== null },
      });
    }

    const incidentId = requireUuid(body.incidentId, "incident ID");
    const nextStatus = body.status;
    if (nextStatus !== "acknowledged" && nextStatus !== "resolved") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Choose acknowledged or resolved status.",
        400
      );
    }

    const resolutionNotes =
      typeof body.resolutionNotes === "string"
        ? body.resolutionNotes.trim().slice(0, 1000)
        : "";
    const now = new Date().toISOString();
    const updatePayload =
      nextStatus === "acknowledged"
        ? {
            status: "acknowledged",
            acknowledged_by: user.id,
            acknowledged_at: now,
          }
        : {
            status: "resolved",
            acknowledged_by: user.id,
            acknowledged_at: now,
            resolved_at: now,
          };

    const { data, error } = await supabase
      .schema("public")
      .from("sos_incidents")
      .update(updatePayload)
      .eq("id", incidentId)
      .select("id, status, acknowledged_by, acknowledged_at, resolved_at, details")
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "SOS incident could not be updated.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError("INVALID_REQUEST", "SOS incident not found.", 404);
    }

    await recordAdminAuditLog(
      supabase,
      user.id,
      `sos_${nextStatus}`,
      "sos_incident",
      incidentId,
      resolutionNotes ? { resolutionNotes } : {}
    );

    return apiPrivateSuccess({
      incident: {
        ...data,
        notes: data.details ?? null,
        resolution_notes: null,
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/admin/safety");
  }
}
