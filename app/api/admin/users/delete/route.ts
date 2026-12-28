import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import { createServiceRoleClient } from "@/lib/supabase/server";

async function expectSelect<T>(
  result: PromiseLike<{
    data: T | null;
    error: { message?: string } | null;
  }>,
  message: string
): Promise<T | null> {
  const { data, error } = await result;
  if (error) {
    throw new ApiError("INTERNAL_ERROR", message, 500, error);
  }
  return data;
}

function deleteRpcError(error: { message?: string } | null) {
  const message = error?.message ?? "";
  if (message.includes("ACCOUNT_NOT_FOUND")) {
    return new ApiError(
      "INVALID_REQUEST",
      "The requested user was not found.",
      404,
      error
    );
  }
  if (message.includes("ADMIN_TARGET")) {
    return new ApiError(
      "INVALID_REQUEST",
      "Admin accounts cannot be deleted with this action.",
      400,
      error
    );
  }
  if (message.includes("NOT_FRAUD_TARGET")) {
    return new ApiError(
      "INVALID_REQUEST",
      "This account is not the target of an identity fraud report.",
      403,
      error
    );
  }
  return new ApiError(
    "INTERNAL_ERROR",
    "The account could not be deleted. No data was changed.",
    500,
    error
  );
}

export async function DELETE(request: Request) {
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
        "A valid fraud account deletion is required.",
        400
      );
    }

    const targetUserId = requireUuid(body.userId, "user ID");
    if (targetUserId === user.id) {
      throw new ApiError(
        "INVALID_REQUEST",
        "You cannot delete your own account.",
        403
      );
    }

    let serviceClient;
    try {
      serviceClient = createServiceRoleClient();
    } catch (configError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Admin account deletion service is not configured.",
        503,
        configError
      );
    }

    const db = serviceClient.schema("public");

    const targetProfile = await expectSelect<{
      id: string;
      full_name: string | null;
      email: string | null;
      role: string | null;
    }>(
      db
        .from("users")
        .select("id, full_name, email, role")
        .eq("id", targetUserId)
        .maybeSingle(),
      "The account could not be loaded."
    );
    if (targetProfile === null) {
      throw new ApiError(
        "INVALID_REQUEST",
        "The requested user was not found.",
        404
      );
    }
    if (targetProfile.role === "admin") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Admin accounts cannot be deleted with this action.",
        400
      );
    }

    // Only accounts reported as identity fraud targets can be deleted here.
    const fraudReport = await expectSelect<{
      ride_id: string;
      mismatch_reason: string | null;
    }>(
      db
        .from("ride_photo_verifications")
        .select("ride_id, mismatch_reason")
        .eq("mismatch_target_user_id", targetUserId)
        .eq("mismatch_blocked", true)
        .limit(1)
        .maybeSingle(),
      "The fraud report could not be loaded."
    );
    if (fraudReport === null) {
      throw new ApiError(
        "INVALID_REQUEST",
        "This account is not the target of an identity fraud report.",
        403
      );
    }

    // Delete the app rows and the login account in one database transaction.
    const { error: rpcError } = await serviceClient.rpc(
      "delete_fraud_target_account",
      { p_user_id: targetUserId }
    );
    if (rpcError) {
      throw deleteRpcError(rpcError);
    }

    // Keep the audit log entry for the deletion.
    await recordAdminAuditLog(
      supabase,
      user.id,
      "delete_user_fraud",
      "user",
      targetUserId,
      {
        fullName: targetProfile.full_name,
        email: targetProfile.email,
        role: targetProfile.role,
        rideId: fraudReport.ride_id,
        fraudReason: fraudReport.mismatch_reason,
      }
    );

    return apiPrivateSuccess({
      deleted: {
        userId: targetUserId,
        email: targetProfile.email,
        rideId: fraudReport.ride_id,
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "DELETE /api/admin/users/delete");
  }
}
