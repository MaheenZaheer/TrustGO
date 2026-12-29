import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import { formatSafetyAlertDetails } from "@/lib/live-photo-verification";
import { createPrivateLivePhotoSignedUrl } from "@/lib/supabase/live-verification-storage";
import { createServiceRoleClient } from "@/lib/supabase/server";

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
        "id, ride_id, reporter_id, latitude, longitude, message, status, acknowledged_by, acknowledged_at, resolved_at, created_at"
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
        "id, ride_id, user_id, alert_type, severity, title, message, metadata, acknowledged_at, created_at"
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
    const alerts = (alertsResult.data ?? []) as Array<{
      id: string;
      ride_id: string;
      user_id: string | null;
      alert_type: string;
      severity: string;
      title: string;
      message: string | null;
      metadata: Record<string, unknown>;
      acknowledged_at: string | null;
      created_at: string;
    }>;

    // Load live-photo identity fraud reports (mismatch_blocked = true).
    let fraudReports: Array<{
      ride_id: string;
      mismatch_reported_by: string | null;
      mismatch_reported_role: "passenger" | "driver" | null;
      mismatch_target_user_id: string | null;
      mismatch_reason: string | null;
      mismatch_reported_at: string | null;
      admin_resolved_at: string | null;
      reporterName: string;
      targetName: string;
      targetEmail: string;
      targetPhone: string;
      targetRole: string;
      targetIsActive: boolean | null;
      passengerPhotoUrl: string | null;
      driverPhotoUrl: string | null;
    }> = [];

    try {
      const serviceClient = createServiceRoleClient();
      const { data: mismatchRows, error: mismatchError } = await serviceClient
        .schema("public")
        .from("ride_photo_verifications")
        .select(
          "ride_id, passenger_photo_path, driver_photo_path, mismatch_reported_by, mismatch_reported_role, mismatch_target_user_id, mismatch_reason, mismatch_reported_at, admin_resolved_at"
        )
        .eq("mismatch_blocked", true)
        .order("mismatch_reported_at", { ascending: false })
        .limit(100);

      if (!mismatchError && mismatchRows && mismatchRows.length > 0) {
        const fraudUserIds = [
          ...new Set(
            mismatchRows.flatMap((row) =>
              [row.mismatch_reported_by, row.mismatch_target_user_id].filter(
                (id): id is string => typeof id === "string"
              )
            )
          ),
        ];

        const fraudUserMap = new Map<
          string,
          {
            full_name: string | null;
            email: string | null;
            phone: string | null;
            role: string | null;
            is_active: boolean | null;
          }
        >();
        if (fraudUserIds.length > 0) {
          const { data: fraudUsers } = await db
            .from("users")
            .select("id, full_name, email, phone, role, is_active")
            .in("id", fraudUserIds);
          for (const u of fraudUsers ?? []) {
            fraudUserMap.set(u.id, u);
          }
        }

        fraudReports = await Promise.all(
          mismatchRows.map(async (row) => {
            const reporter = row.mismatch_reported_by
              ? fraudUserMap.get(row.mismatch_reported_by)
              : undefined;
            const target = row.mismatch_target_user_id
              ? fraudUserMap.get(row.mismatch_target_user_id)
              : undefined;
            const [pSigned, dSigned] = await Promise.all([
              row.passenger_photo_path
                ? createPrivateLivePhotoSignedUrl(row.passenger_photo_path).catch(
                    () => null
                  )
                : Promise.resolve(null),
              row.driver_photo_path
                ? createPrivateLivePhotoSignedUrl(row.driver_photo_path).catch(
                    () => null
                  )
                : Promise.resolve(null),
            ]);
            return {
              ride_id: row.ride_id,
              mismatch_reported_by: row.mismatch_reported_by ?? null,
              mismatch_reported_role: row.mismatch_reported_role ?? null,
              mismatch_target_user_id: row.mismatch_target_user_id ?? null,
              mismatch_reason: row.mismatch_reason ?? null,
              mismatch_reported_at: row.mismatch_reported_at ?? null,
              admin_resolved_at: row.admin_resolved_at ?? null,
              reporterName: reporter?.full_name ?? "Unknown",
              targetName: target?.full_name ?? "Unknown",
              targetEmail: target?.email ?? "",
              targetPhone: target?.phone ?? "",
              targetRole:
                target?.role ??
                (row.mismatch_reported_role === "passenger"
                  ? "driver"
                  : "passenger"),
              targetIsActive: target?.is_active ?? null,
              passengerPhotoUrl:
                pSigned && !pSigned.error ? pSigned.data?.signedUrl ?? null : null,
              driverPhotoUrl:
                dSigned && !dSigned.error ? dSigned.data?.signedUrl ?? null : null,
            };
          })
        );
      }
    } catch (fraudLoadError) {
      console.error("[GET /api/admin/safety] fraudReports load skipped:", fraudLoadError);
    }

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
          .map((item) => item.reporter_id)
          .filter((id): id is string => typeof id === "string")
      ),
    ];
  let usersById = new Map<string, { full_name: string | null; phone: string | null; role: string | null }>();
    if (userIds.length > 0) {
      const { data: users } = await db
        .from("users")
        .select("id, full_name, phone, role")
        .in("id", userIds);
      usersById = new Map(
        (users ?? []).map((u) => [u.id, { full_name: u.full_name, phone: u.phone, role: u.role }])
      );
    }

    const incidentIds = incidents.map((incident) => incident.id);
    const resolutionNotesByIncident = new Map<string, string>();
    if (incidentIds.length > 0) {
      const { data: resolutionLogs } = await db
        .from("admin_audit_logs")
        .select("target_id, details, created_at")
        .eq("action", "sos_resolved")
        .in("target_id", incidentIds)
        .order("created_at", { ascending: false });
      for (const entry of resolutionLogs ?? []) {
        const notes =
          entry.details && typeof entry.details === "object"
            ? (entry.details as Record<string, unknown>).resolutionNotes
            : null;
        if (
          typeof entry.target_id === "string" &&
          typeof notes === "string" &&
          notes.trim() &&
          !resolutionNotesByIncident.has(entry.target_id)
        ) {
          resolutionNotesByIncident.set(entry.target_id, notes);
        }
      }
    }

    return apiPrivateSuccess({
      incidents: incidents.map((item) => ({
        ...item,
        triggered_by: item.reporter_id,
        trigger_role: usersById.get(item.reporter_id)?.role ?? "unknown",
        notes: item.message ?? null,
        resolution_notes: resolutionNotesByIncident.get(item.id) ?? null,
        triggeredByName: usersById.get(item.reporter_id)?.full_name ?? "Unknown",
        triggeredByPhone: usersById.get(item.reporter_id)?.phone ?? "",
      })),
      alerts: alerts.map((item) => ({
        ...item,
        details: formatSafetyAlertDetails(item.metadata ?? item.message ?? item.title),
        acknowledged: item.acknowledged_at !== null,
        latitude: locationByRide.get(item.ride_id)?.latitude ?? null,
        longitude: locationByRide.get(item.ride_id)?.longitude ?? null,
      })),
      fraudReports,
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
          acknowledged_at: new Date().toISOString(),
        })
        .eq("id", alertId)
        .select("id, acknowledged_at")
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
            updated_at: now,
          }
      : {
          status: "resolved",
          acknowledged_by: user.id,
          acknowledged_at: now,
          resolved_at: now,
          updated_at: now,
        };

    const { data, error } = await supabase
      .schema("public")
      .from("sos_incidents")
      .update(updatePayload)
      .eq("id", incidentId)
      .select("id, ride_id, reporter_id, latitude, longitude, message, status, acknowledged_by, acknowledged_at, resolved_at, created_at")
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
        triggered_by: data.reporter_id,
        trigger_role: "unknown",
        notes: data.message ?? null,
        resolution_notes: resolutionNotes || null,
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/admin/safety");
  }
}
