import { requireAdmin } from "@/lib/api/auth";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    const { data: drivers, error: driversError } = await supabase
      .schema("public")
      .from("users")
      .select("id, full_name, email, phone, gender, gender_verified, is_active")
      .eq("role", "driver")
      .order("full_name", { ascending: true });

    if (driversError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Driver accounts could not be loaded.",
        500,
        driversError
      );
    }

    const driverIds = (drivers ?? []).map((driver) => driver.id);
    if (driverIds.length === 0) {
      return apiPrivateSuccess({ drivers: [] });
    }

    const { data: vehicles, error: vehiclesError } = await supabase
      .schema("public")
      .from("vehicles")
      .select("id, driver_id, vehicle_type, make, model, color, registration_number, is_verified")
      .in("driver_id", driverIds);

    if (vehiclesError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Driver vehicle records could not be loaded.",
        500,
        vehiclesError
      );
    }

    const { data: applications, error: applicationsError } = await supabase
      .schema("public")
      .from("driver_verification_applications")
      .select(
        "id, driver_id, vehicle_id, status, submitted_at, reviewed_at, reviewed_by, rejection_reason"
      )
      .in("driver_id", driverIds)
      .neq("status", "draft")
      .order("submitted_at", { ascending: false })
      .limit(500);
    if (applicationsError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Driver applications could not be loaded.",
        500,
        applicationsError
      );
    }

    const applicationIds = (applications ?? []).map((application) => application.id);
    let documents: Array<Record<string, unknown>> = [];
    if (applicationIds.length > 0) {
      const { data, error } = await supabase
        .schema("public")
        .from("driver_verification_documents")
        .select(
          "id, application_id, document_type, content_type, size_bytes, created_at"
        )
        .in("application_id", applicationIds)
        .order("created_at", { ascending: false });
      if (error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Driver application documents could not be loaded.",
          500,
          error
        );
      }
      documents = data ?? [];
    }

    const vehiclesByDriver = new Map<string, typeof vehicles>();
    for (const vehicle of vehicles ?? []) {
      const current = vehiclesByDriver.get(vehicle.driver_id) ?? [];
      current.push(vehicle);
      vehiclesByDriver.set(vehicle.driver_id, current);
    }

    const documentsByApplication = new Map<string, typeof documents>();
    for (const document of documents) {
      const applicationId = String(document.application_id);
      const current = documentsByApplication.get(applicationId) ?? [];
      current.push(document);
      documentsByApplication.set(applicationId, current);
    }

    const applicationsWithDocuments = (applications ?? []).map((application) => ({
      ...application,
      documents: documentsByApplication.get(application.id) ?? [],
    }));
    const applicationsByDriver = new Map<
      string,
      (typeof applicationsWithDocuments)[number][]
    >();
    for (const application of applicationsWithDocuments) {
      const current = applicationsByDriver.get(application.driver_id) ?? [];
      current.push(application);
      applicationsByDriver.set(application.driver_id, current);
    }

    return apiPrivateSuccess({
      drivers: (drivers ?? []).map((driver) => ({
        ...driver,
        vehicles: vehiclesByDriver.get(driver.id) ?? [],
        applications: applicationsByDriver.get(driver.id) ?? [],
      })),
      documentApplicationsAvailable: true,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/drivers");
  }
}
