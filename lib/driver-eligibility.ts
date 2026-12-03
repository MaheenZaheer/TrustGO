export const DRIVER_RIDE_CATEGORIES = [
  "standard",
  "women driver",
  "premium",
  "suv",
] as const;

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
