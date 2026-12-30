import { requireDriver } from "@/lib/api/driver";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import { evaluatePremiumEligibility } from "@/lib/driver-eligibility";

const VEHICLE_TYPES = ["Standard", "Premium", "SUV"] as const;

function requireVehicleText(value: unknown, label: string, maxLength: number) {
  if (typeof value !== "string") {
    throw new ApiError("INVALID_REQUEST", `Enter a valid ${label}.`, 400);
  }
  const text = value.trim();
  if (!text || text.length > maxLength) {
    throw new ApiError(
      "INVALID_REQUEST",
      `${label} must be between 1 and ${maxLength} characters.`,
      400
    );
  }
  return text;
}

export async function PUT(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Valid vehicle details are required.", 400);
    }

    const requestedType =
      typeof body.vehicleType === "string" ? body.vehicleType.trim() : "";
    const canonicalVehicleType = VEHICLE_TYPES.find(
      (type) => type.toLowerCase() === requestedType.toLowerCase()
    );
    if (!canonicalVehicleType) {
      throw new ApiError("INVALID_REQUEST", "Select a supported vehicle category.", 400);
    }

    const modelYearRaw =
      body.modelYear === undefined || body.modelYear === null || body.modelYear === ""
        ? null
        : Number(body.modelYear);
    const hasAc = typeof body.hasAc === "boolean" ? body.hasAc : null;
    const acWorking = typeof body.acWorking === "boolean" ? body.acWorking : null;
    const condition =
      typeof body.condition === "string" ? body.condition.trim().toLowerCase() : null;

    const premiumEligibility =
      modelYearRaw !== null || hasAc !== null || acWorking !== null || condition !== null
        ? evaluatePremiumEligibility({
            modelYear: modelYearRaw,
            hasAc,
            acWorking,
            condition,
          })
        : null;

    if (
      canonicalVehicleType === "Premium" &&
      premiumEligibility &&
      !premiumEligibility.eligible
    ) {
      throw new ApiError(
        "INVALID_REQUEST",
        `Vehicle does not qualify for Premium: ${premiumEligibility.reasons.join(" ")}`,
        400
      );
    }

    const values = {
      vehicle_type: canonicalVehicleType,
      make: requireVehicleText(body.make, "vehicle make", 80),
      model: requireVehicleText(body.model, "vehicle model", 80),
      color: requireVehicleText(body.color, "vehicle color", 40),
      registration_number: requireVehicleText(
        body.registrationNumber,
        "registration number",
        24
      ),
    };

    if (Object.hasOwn(body, "vehicleId")) {
      const vehicleId = requireUuid(body.vehicleId, "vehicle");
      const { data, error } = await supabase
        .from("vehicles")
        .update(values)
        .eq("id", vehicleId)
        .eq("driver_id", user.id)
        .select("*")
        .maybeSingle();

      if (error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your vehicle details could not be saved.",
          500,
          error
        );
      }
      if (!data) {
        throw new ApiError("VEHICLE_NOT_FOUND", "Your vehicle could not be found.", 404);
      }
      return apiSuccess({ vehicle: data, premiumEligibility });
    }

    const { data: existing, error: existingError } = await supabase
      .from("vehicles")
      .select("id")
      .eq("driver_id", user.id)
      .limit(1)
      .maybeSingle();
    if (existingError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your vehicle details could not be verified.",
        500,
        existingError
      );
    }
    if (existing) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Choose your existing vehicle to update its details.",
        409
      );
    }

    const { data, error } = await supabase
      .from("vehicles")
      .insert({ ...values, driver_id: user.id, is_verified: false })
      .select("*")
      .single();
    if (error || !data) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your vehicle details could not be saved.",
        500,
        error
      );
    }

    return apiSuccess({ vehicle: data, premiumEligibility }, 201);
  } catch (error) {
    return apiErrorResponse(error, "PUT /api/driver/vehicle");
  }
}
