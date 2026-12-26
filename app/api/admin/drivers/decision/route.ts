import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import { REQUIRED_DRIVER_DOCUMENT_TYPES } from "@/lib/driver-verification";
import { isRecord, requireUuid } from "@/lib/api/validation";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";

export async function PATCH(request: Request) {
  try {
    const { supabase, user } = await requireAdmin(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }

    if (
      !isRecord(body) ||
      (body.decision !== "approved" && body.decision !== "rejected")
    ) {
      throw new ApiError("INVALID_REQUEST", "Choose approve or reject.", 400);
    }

    const applicationId = requireUuid(body.applicationId, "application ID");
    const rejectionReason =
      typeof body.rejectionReason === "string" ? body.rejectionReason.trim() : "";
    if (
      body.decision === "rejected" &&
      (rejectionReason.length < 1 || rejectionReason.length > 1000)
    ) {
      throw new ApiError(
        "INVALID_REQUEST",
        "A rejection reason between 1 and 1000 characters is required.",
        400
      );
    }

    const { data: application, error: applicationError } = await supabase
      .schema("public")
      .from("driver_verification_applications")
      .select("id, status")
      .eq("id", applicationId)
      .maybeSingle();
    if (applicationError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The application could not be loaded.",
        500,
        applicationError
      );
    }
    if (!application || application.status !== "pending") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Only pending applications can receive a decision.",
        409
      );
    }

    if (body.decision === "approved") {
      const { data: documents, error: documentsError } = await supabase
        .schema("public")
        .from("driver_verification_documents")
        .select("document_type")
        .eq("application_id", applicationId);
      if (documentsError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Application documents could not be checked.",
          500,
          documentsError
        );
      }
      const presentTypes = new Set(
        (documents ?? []).map((document) => document.document_type)
      );
      const missingTypes = REQUIRED_DRIVER_DOCUMENT_TYPES.filter(
        (documentType) => !presentTypes.has(documentType)
      );
      if (missingTypes.length > 0) {
        throw new ApiError(
          "INVALID_REQUEST",
          `Required documents are missing: ${missingTypes.join(", ")}.`,
          409
        );
      }
    }

    const { data, error } = await supabase
      .schema("public")
      .rpc("review_driver_verification_application", {
        p_application_id: applicationId,
        p_decision: body.decision,
        p_rejection_reason:
          body.decision === "rejected" ? rejectionReason : null,
      });

    if (error || !data) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The application decision could not be saved. Refresh and try again.",
        500,
        error
      );
    }

    await recordAdminAuditLog(
      supabase,
      user.id,
      `driver_application_${body.decision}`,
      "driver_verification_application",
      applicationId,
      body.decision === "rejected" ? { rejectionReason } : {}
    );

    return apiPrivateSuccess({ application: data });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/admin/drivers/decision");
  }
}
