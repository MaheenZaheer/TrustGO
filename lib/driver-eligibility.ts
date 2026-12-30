export const DRIVER_RIDE_CATEGORIES = [
  "standard",
  "premium",
  "suv",
] as const;

export const VEHICLE_CONDITIONS = ["excellent", "good", "fair"] as const;
export type VehicleCondition = (typeof VEHICLE_CONDITIONS)[number];

export const PREMIUM_ELIGIBILITY_RULES = {
  minModelYear: 2018,
  requireWorkingAc: true,
  allowedConditions: ["excellent", "good"] as readonly VehicleCondition[],
};

export function evaluatePremiumEligibility(input: {
  modelYear?: number | null;
  hasAc?: boolean | null;
  acWorking?: boolean | null;
  condition?: string | null;
}): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const currentYear = new Date().getFullYear();

  if (
    typeof input.modelYear !== "number" ||
    !Number.isInteger(input.modelYear) ||
    input.modelYear < PREMIUM_ELIGIBILITY_RULES.minModelYear ||
    input.modelYear > currentYear + 1
  ) {
    reasons.push(
      `Vehicle must be model year ${PREMIUM_ELIGIBILITY_RULES.minModelYear} or newer.`
    );
  }

  if (PREMIUM_ELIGIBILITY_RULES.requireWorkingAc) {
    if (input.hasAc !== true || input.acWorking !== true) {
      reasons.push("Air conditioning must be installed and working.");
    }
  }

  const normalizedCondition = input.condition?.trim().toLowerCase() ?? "";
  if (
    !PREMIUM_ELIGIBILITY_RULES.allowedConditions.includes(
      normalizedCondition as VehicleCondition
    )
  ) {
    reasons.push("Vehicle condition must be rated Good or Excellent.");
  }

  return {
    eligible: reasons.length === 0,
    reasons,
  };
}

export const DRIVER_GENDER_PREFERENCES = ["female", "male", "either"] as const;
export type DriverGenderPreference = (typeof DRIVER_GENDER_PREFERENCES)[number];

export function resolvePassengerDriverPreference(
  passengerGender: string | null | undefined,
  _rideCategory: string,
  requestedPreference?: string | null
): { ok: true; preference: DriverGenderPreference } | { ok: false; message: string } {
  const normalizedGender = passengerGender?.trim().toLowerCase() ?? "";
  const normalizedPref = requestedPreference?.trim().toLowerCase() ?? "";

  if (normalizedGender !== "female") {
    if (normalizedPref && normalizedPref !== "male") {
      return {
        ok: false,
        message:
          "Only female passengers can request a female driver or either driver.",
      };
    }
    return { ok: true, preference: "male" };
  }

  if (!normalizedPref) {
    return { ok: true, preference: "either" };
  }
  if (
    normalizedPref !== "female" &&
    normalizedPref !== "male" &&
    normalizedPref !== "either"
  ) {
    return { ok: false, message: "Select a valid driver gender preference." };
  }
  return { ok: true, preference: normalizedPref };
}

export function isDriverGenderMatchForRide(params: {
  passengerGender?: string | null;
  driverGenderPreference: string | null | undefined;
  rideCategory: string | null | undefined;
  driverGender: string | null | undefined;
  driverGenderVerified: boolean;
  driverAcceptMalePassengers: boolean;
}): boolean {
  const pref = params.driverGenderPreference?.trim().toLowerCase() ?? "";
  const driverGender = params.driverGender?.trim().toLowerCase() ?? "";
  const passengerGender = params.passengerGender?.trim().toLowerCase() ?? "";

  if (pref === "female") {
    return driverGender === "female" && params.driverGenderVerified;
  }

  if (pref === "male") {
    if (driverGender === "male") {
      return true;
    }
    return (
      passengerGender !== "female" &&
      driverGender === "female" &&
      params.driverGenderVerified &&
      params.driverAcceptMalePassengers
    );
  }

  if (pref === "either") {
    return (
      driverGender === "male" ||
      (driverGender === "female" && params.driverGenderVerified)
    );
  }

  return false;
}

export function isVehicleEligibleForRide(
  rideCategory: string | null,
  vehicleType: string | null,
  vehicleVerified: boolean,
  _driverGender?: string | null,
  _genderVerified?: boolean
): boolean {
  void _driverGender;
  void _genderVerified;
  const category = rideCategory?.trim().toLowerCase();
  if (
    !category ||
    !DRIVER_RIDE_CATEGORIES.some((supportedCategory) => supportedCategory === category)
  ) {
    return false;
  }
  if (!vehicleVerified) return false;
  return vehicleType?.trim().toLowerCase() === category;
}

export function isDriverLocationEligible(
  location:
    | {
        is_online: boolean;
        is_available: boolean;
        updated_at: string | null;
      }
    | null,
  now = Date.now()
): boolean {
  if (!location?.is_online || !location.is_available || !location.updated_at) {
    return false;
  }
  const updatedAt = new Date(location.updated_at).getTime();
  return (
    Number.isFinite(updatedAt) &&
    now - updatedAt <= 15 * 60 * 1000 &&
    updatedAt <= now + 60_000
  );
}
