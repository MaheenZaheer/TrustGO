export const DRIVER_RIDE_CATEGORIES = [
  "standard",
  "women driver",
  "premium",
  "suv",
] as const;

export const DRIVER_GENDER_PREFERENCES = ["female", "male", "either"] as const;
export type DriverGenderPreference = (typeof DRIVER_GENDER_PREFERENCES)[number];

export function resolvePassengerDriverPreference(
  passengerGender: string | null | undefined,
  rideCategory: string,
  requestedPreference?: string | null
): { ok: true; preference: DriverGenderPreference } | { ok: false; message: string } {
  const normalizedGender = passengerGender?.trim().toLowerCase() ?? "";
  const normalizedCategory = rideCategory.trim().toLowerCase();
  const normalizedPref = requestedPreference?.trim().toLowerCase() ?? "";

  if (normalizedCategory === "women driver") {
    if (normalizedGender !== "female") {
      return {
        ok: false,
        message: "Only female passengers can book the Women Driver category.",
      };
    }
    if (normalizedPref && normalizedPref !== "female") {
      return {
        ok: false,
        message: "Women Driver rides require a female driver preference.",
      };
    }
    return { ok: true, preference: "female" };
  }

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
  const category = params.rideCategory?.trim().toLowerCase() ?? "";
  const pref = params.driverGenderPreference?.trim().toLowerCase() ?? "";
  const driverGender = params.driverGender?.trim().toLowerCase() ?? "";
  const passengerGender = params.passengerGender?.trim().toLowerCase() ?? "";

  if (category === "women driver" || pref === "female") {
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
  driverGender: string | null,
  genderVerified: boolean
): boolean {
  const category = rideCategory?.trim().toLowerCase();
  if (
    !category ||
    !DRIVER_RIDE_CATEGORIES.some((supportedCategory) => supportedCategory === category)
  ) {
    return false;
  }
  if (!vehicleVerified) return false;

  if (category === "women driver") {
    return driverGender?.trim().toLowerCase() === "female" && genderVerified;
  }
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
