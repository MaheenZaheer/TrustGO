import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

export async function PATCH(request: Request) {
  try {
    const { supabase, user } = await requireAdmin(request);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }

    if (!isRecord(body) || typeof body.genderVerified !== "boolean") {
      throw new ApiError(
        "INVALID_REQUEST",
        "A valid gender verification status is required.",
        400
      );
    }

    const driverId = requireUuid(body.driverId, "driver ID");

    const { data: driver, error: lookupError } = await supabase
      .schema("public")
      .from("users")
      .select("id, role, gender, gender_verified")
      .eq("id", driverId)
      .maybeSingle();

    if (lookupError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The driver account could not be loaded.",
        500,
        lookupError
      );
    }
    if (!driver || driver.role !== "driver") {
      throw new ApiError(
        "INVALID_REQUEST",
        "The requested driver account was not found.",
        404
      );
    }

    if (body.genderVerified && !driver.gender?.trim()) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Driver must set their gender before it can be verified.",
        409
      );
    }

    const { data: updated, error: updateError } = await supabase
      .schema("public")
      .from("users")
      .update({ gender_verified: body.genderVerified })
      .eq("id", driverId)
      .eq("role", "driver")
      .select("id, full_name, gender, gender_verified")
      .maybeSingle();

    if (updateError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Driver gender verification could not be updated.",
        500,
        updateError
      );
    }
    if (!updated) {
      throw new ApiError(
        "INVALID_REQUEST",
        "The requested driver account was not found.",
        404
      );
    }

    await recordAdminAuditLog(
      supabase,
      user.id,
      body.genderVerified
        ? "verify_driver_gender"
        : "revoke_driver_gender_verification",
      "user",
      driverId,
      { genderVerified: body.genderVerified }
    );

    return apiPrivateSuccess({ driver: updated });
  } catch (error) {
    return apiErrorResponse(
      error,
      "PATCH /api/admin/drivers/gender-verification"
    );
  }
}
