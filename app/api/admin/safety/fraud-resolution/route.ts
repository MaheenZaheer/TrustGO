import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import { createServiceRoleClient } from "@/lib/supabase/server";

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
      throw new ApiError(
        "INVALID_REQUEST",
        "A valid fraud report update is required.",
        400
      );
    }

    const rideId = requireUuid(body.rideId, "booking");
    const resolutionNotes =
      typeof body.resolutionNotes === "string"
        ? body.resolutionNotes.trim().slice(0, 1000)
        : "";

    let serviceClient;
    try {
      serviceClient = createServiceRoleClient();
    } catch (configError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Admin fraud report service is not configured.",
        503,
        configError
      );
    }

    const now = new Date().toISOString();
    const { data, error } = await serviceClient
      .schema("public")
      .from("ride_photo_verifications")
      .update({
        admin_resolved_by: user.id,
        admin_resolved_at: now,
        updated_at: now,
      })
      .eq("ride_id", rideId)
      .eq("mismatch_blocked", true)
      .select("ride_id, admin_resolved_by, admin_resolved_at")
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Fraud report could not be resolved.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Fraud report was not found.",
        404
      );
    }

    await recordAdminAuditLog(
      supabase,
      user.id,
      "resolve_identity_fraud_report",
      "ride_photo_verification",
      rideId,
      resolutionNotes ? { resolutionNotes } : {}
    );

    return apiPrivateSuccess({ report: data });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/admin/safety/fraud-resolution");
  }
}
