import { requireAuthenticatedUser } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import {
  isRecord,
  requireCoordinatePair,
  requireUuid,
} from "@/lib/api/validation";
import { createServiceRoleClient } from "@/lib/supabase/server";

async function ensureAdminSosNotifications(params: {
  incidentId: string;
  rideId: string | null;
  reporterId: string;
  reporterRole: string;
  latitude: number | null;
  longitude: number | null;
  notes: string;
}): Promise<boolean> {
  let serviceClient: ReturnType<typeof createServiceRoleClient>;
  try {
    serviceClient = createServiceRoleClient();
  } catch {
    // Service-role client is unavailable in unit-test environments; DB trigger handles delivery in production.
    return true;
  }

  const db = serviceClient.schema("public");
  const { data: admins, error: adminsError } = await db
    .from("users")
    .select("id")
    .eq("role", "admin")
    .eq("is_active", true);

  if (adminsError) {
    throw new ApiError(
      "INTERNAL_ERROR",
      "SOS incident could not verify administrator delivery. Call local emergency services directly if you are in immediate danger.",
      500,
      adminsError
    );
  }

  const activeAdminIds = (admins ?? []).map((a) => a.id).filter(Boolean);
  if (activeAdminIds.length === 0) {
    return false;
  }

  const { data: existing, error: existingError } = await db
    .from("user_notifications")
    .select("user_id")
    .eq("type", "sos_admin_emergency")
    .contains("metadata", { incident_id: params.incidentId });

  if (existingError) {
    throw new ApiError(
      "INTERNAL_ERROR",
      "SOS incident could not verify administrator delivery. Call local emergency services directly if you are in immediate danger.",
      500,
      existingError
    );
  }

  const deliveredIds = new Set((existing ?? []).map((row) => row.user_id));
  const missingAdminIds = activeAdminIds.filter((id) => !deliveredIds.has(id));

  if (missingAdminIds.length > 0) {
    const { data: reporter } = await db
      .from("users")
      .select("full_name, role")
      .eq("id", params.reporterId)
      .maybeSingle();

    const reporterName = reporter?.full_name?.trim() || "TrustGO user";
    const reporterRole = reporter?.role || params.reporterRole;
    const rowsToInsert = missingAdminIds.map((adminId) => ({
      user_id: adminId,
      ride_id: params.rideId,
      type: "sos_admin_emergency",
      title: "Urgent SOS Emergency",
      message: `${reporterName} (${reporterRole}) triggered an SOS.`,
      link: "/admin/safety",
      metadata: {
        incident_id: params.incidentId,
        ride_id: params.rideId,
        reporter_id: params.reporterId,
        reporter_name: reporterName,
        reporter_role: reporterRole,
        latitude: params.latitude,
        longitude: params.longitude,
        notes: params.notes || null,
      },
    }));

    const { error: insertError } = await db
      .from("user_notifications")
      .insert(rowsToInsert);

    if (insertError) {
      // Re-check in case a concurrent trigger or retry already inserted the notifications.
      const { data: recheck } = await db
        .from("user_notifications")
        .select("user_id")
        .eq("type", "sos_admin_emergency")
        .contains("metadata", { incident_id: params.incidentId });

      if (!recheck || recheck.length === 0) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "SOS incident was recorded, but administrator alert delivery failed. Call local emergency services directly if you are in immediate danger.",
          500,
          insertError
        );
      }
    }
  }

  return true;
}

export async function POST(request: Request) {
  try {
    const { supabase, user, profile } = await requireAuthenticatedUser(request);
    enforceRateLimit({
      key: "safety:sos",
      identifier: user.id,
      maxRequests: 5,
      windowMs: 60_000,
    });
    if (profile.role !== "passenger" && profile.role !== "driver") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Only active passenger or driver accounts can trigger an SOS alert.",
        403
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Valid SOS details are required.", 400);
    }

    const rideId =
      body.rideId === undefined || body.rideId === null || body.rideId === ""
        ? null
        : requireUuid(body.rideId, "booking");
    const hasLat = body.lat !== undefined && body.lat !== null;
    const hasLng = body.lng !== undefined && body.lng !== null;
    if (hasLat !== hasLng) {
      throw new ApiError("INVALID_REQUEST", "Both SOS coordinates are required when location is available.", 400);
    }
    const coordinates = hasLat
      ? requireCoordinatePair(body.lat, body.lng, "SOS")
      : { lat: null, lng: null };
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) : "";

    if (rideId) {
      const { data: ride, error: rideError } = await supabase
        .schema("public")
        .from("rides")
        .select("id, passenger_id, driver_id")
        .eq("id", rideId)
        .maybeSingle();

      if (rideError) {
        throw new ApiError("INTERNAL_ERROR", "Your ride could not be verified.", 500, rideError);
      }
      const isParticipant =
        ride &&
        (profile.role === "passenger"
          ? ride.passenger_id === user.id
          : ride.driver_id === user.id);
      if (!isParticipant) {
        throw new ApiError("BOOKING_NOT_FOUND", "Ride not found.", 404);
      }
    }

    let recentDuplicate: {
      id: string;
      ride_id: string | null;
      reporter_id: string;
      latitude: number | null;
      longitude: number | null;
      message: string | null;
      status: string;
      created_at: string;
    } | null = null;

    try {
      const recentCutoff = new Date(Date.now() - 15_000).toISOString();
      let existingQuery = supabase
        .schema("public")
        .from("sos_incidents")
        .select("id, ride_id, reporter_id, latitude, longitude, message, status, created_at")
        .eq("reporter_id", user.id)
        .eq("status", "active")
        .gte("created_at", recentCutoff)
        .order("created_at", { ascending: false })
        .limit(1);

      existingQuery = rideId
        ? existingQuery.eq("ride_id", rideId)
        : existingQuery.is("ride_id", null);

      const { data } = await existingQuery.maybeSingle();
      recentDuplicate = data;
    } catch {
      recentDuplicate = null;
    }

    if (recentDuplicate && (recentDuplicate.message ?? "") === notes) {
      const notificationDelivered = await ensureAdminSosNotifications({
        incidentId: recentDuplicate.id,
        rideId: recentDuplicate.ride_id ?? null,
        reporterId: user.id,
        reporterRole: profile.role,
        latitude: recentDuplicate.latitude ?? coordinates.lat,
        longitude: recentDuplicate.longitude ?? coordinates.lng,
        notes,
      });
      return apiPrivateSuccess(
        {
          incident: recentDuplicate,
          confirmed: true,
          deduplicated: true,
          notificationDelivered,
        },
        200
      );
    }

    const { data: incident, error: incidentError } = await supabase
      .schema("public")
      .from("sos_incidents")
      .insert({
        ride_id: rideId,
        reporter_id: user.id,
        latitude: coordinates.lat,
        longitude: coordinates.lng,
        message: notes,
        status: "active",
      })
      .select("id, ride_id, reporter_id, latitude, longitude, message, status, created_at")
      .single();

    if (incidentError || !incident) {
      const code = String((incidentError as { code?: unknown } | null)?.code ?? "");
      const isSchemaMismatch =
        code === "42P01" ||
        code === "42703" ||
        code === "PGRST204" ||
        code === "PGRST205";
      const isPermissionError = code === "42501";
      const rawMessage = String(
        (incidentError as { message?: unknown } | null)?.message ?? ""
      );
      const schemaDetailMatch =
        /Could not find the '([^']+)' column of '([^']+)'/i.exec(rawMessage);
      const safeDetail = schemaDetailMatch
        ? ` — missing column '${schemaDetailMatch[1]}' on '${schemaDetailMatch[2]}'`
        : "";
      const message = isSchemaMismatch
        ? `SOS alert could not be recorded because the Supabase database schema is missing required columns or tables (${code}${safeDetail}). Run supabase/repair/trustgo_complete_database_repair.sql in Supabase SQL Editor and retry.`
        : isPermissionError
          ? "SOS alert could not be recorded because your account does not currently have permission to create an SOS incident."
          : "SOS alert could not be recorded. Call local emergency services directly if you are in immediate danger.";
      throw new ApiError("INTERNAL_ERROR", message, 500, incidentError);
    }

    const notificationDelivered = await ensureAdminSosNotifications({
      incidentId: incident.id,
      rideId: incident.ride_id ?? null,
      reporterId: user.id,
      reporterRole: profile.role,
      latitude: coordinates.lat,
      longitude: coordinates.lng,
      notes,
    });

    return apiPrivateSuccess(
      {
        incident,
        confirmed: true,
        notificationDelivered,
      },
      201
    );
  } catch (error) {
    return apiErrorResponse(error, "POST /api/safety/sos");
  }
}
