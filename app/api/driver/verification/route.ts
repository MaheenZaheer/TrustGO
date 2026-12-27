import { requireDriver } from "@/lib/api/driver";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    const [applicationResult, vehiclesResult] = await Promise.all([
      supabase
        .schema("public")
        .from("driver_verification_applications")
        .select(
          "id, driver_id, vehicle_id, status, submitted_at, reviewed_at, rejection_reason"
        )
        .eq("driver_id", user.id)
        .order("submitted_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .schema("public")
        .from("vehicles")
        .select("id, vehicle_type, make, model, color, registration_number, is_verified")
        .eq("driver_id", user.id)
        .order("updated_at", { ascending: false }),
    ]);

    if (applicationResult.error || vehiclesResult.error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your verification information could not be loaded.",
        500,
        applicationResult.error ?? vehiclesResult.error
      );
    }

    let documents: Array<Record<string, unknown>> = [];
    if (applicationResult.data) {
      const { data, error } = await supabase
        .schema("public")
        .from("driver_verification_documents")
        .select("id, document_type, content_type, size_bytes, created_at")
        .eq("application_id", applicationResult.data.id)
        .order("created_at", { ascending: false });
      if (error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your verification documents could not be loaded.",
          500,
          error
        );
      }
      documents = data ?? [];
    }

    return apiPrivateSuccess({
      application: applicationResult.data,
      documents,
      vehicles: vehiclesResult.data ?? [],
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/driver/verification");
  }
}
