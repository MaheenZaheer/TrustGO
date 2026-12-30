import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { requireUuid } from "@/lib/api/validation";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const { supabase } = await requireDriver(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Choose a verification application to submit.", 400);
    }
    const applicationId =
      typeof body === "object" && body !== null && "applicationId" in body
        ? requireUuid((body as { applicationId: unknown }).applicationId, "application ID")
        : requireUuid(null, "application ID");

    const { data: application, error } = await supabase
      .schema("public")
      .rpc("submit_driver_verification_application", {
        p_application_id: applicationId,
      });
    if (error || !application) {
      const message = String(error?.message ?? "");
      if (/required verification documents|six required|draft application/i.test(message)) {
        throw new ApiError(
          "INVALID_REQUEST",
          "Upload all six required document types before submitting the application.",
          409,
          error
        );
      }
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This application was already submitted or is no longer available. Refresh its status and try again.",
        409,
        error
      );
    }

    let adminNotified = false;
    try {
      const serviceClient = createServiceRoleClient();
      const { data: administrators, error: adminLookupError } = await serviceClient
        .schema("public")
        .from("users")
        .select("id")
        .eq("role", "admin")
        .eq("is_active", true);
      if (!adminLookupError && administrators && administrators.length > 0) {
        const { error: notificationError } = await serviceClient
          .schema("public")
          .from("user_notifications")
          .insert(
            administrators.map(({ id }) => ({
              user_id: id,
              type: "driver_application_submitted",
              title: "Driver application ready for review",
              message: "A driver submitted all required verification documents.",
            }))
          );
        adminNotified = !notificationError;
      }
    } catch {
      // Submission remains successful if optional in-app notification delivery is unavailable.
    }

    return apiPrivateSuccess({ application, adminNotified });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/driver/verification/submit");
  }
}
