import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import { isRecord, requireUuid } from "@/lib/api/validation";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";

export async function PATCH(request: Request) {
  try {
    const { supabase, user } = await requireAdmin(request);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body) || typeof body.isActive !== "boolean") {
      throw new ApiError(
        "INVALID_REQUEST",
        "A valid account status is required.",
        400
      );
    }

    const targetUserId = requireUuid(body.userId, "user ID");
    if (targetUserId === user.id) {
      throw new ApiError(
        "INVALID_REQUEST",
        "You cannot change your own account status.",
        403
      );
    }

    const { data, error } = await supabase
      .schema("public")
      .from("users")
      .update({ is_active: body.isActive })
      .eq("id", targetUserId)
      .select("id, full_name, email, role, is_active")
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The account status could not be updated.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError("INVALID_REQUEST", "The requested user was not found.", 404);
    }

    await recordAdminAuditLog(
      supabase,
      user.id,
      body.isActive ? "activate_user" : "deactivate_user",
      "user",
      targetUserId,
      { isActive: body.isActive }
    );

    return apiSuccess({ user: data });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/admin/users/status");
  }
}
