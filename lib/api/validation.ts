import {
  DEFAULT_RIDE_CATEGORIES,
  type PaymentMethod,
} from "@/lib/pricing";
import { isValidCoordinate } from "@/lib/geo";
import { ApiError } from "./response";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new ApiError("INVALID_REQUEST", `A valid ${label} is required.`, 400);
  }
  return value;
}

export function requireFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ApiError(
      "INVALID_REQUEST",
      `A valid ${field} is required.`,
      400
    );
  }
  return value;
}

export function requireQueryNumber(
  value: string | null,
  field: string
): number {
  if (value === null || value.trim() === "") {
    throw new ApiError("INVALID_REQUEST", `A valid ${field} is required.`, 400);
  }
  const parsed = Number(value);
  return requireFiniteNumber(parsed, field);
}

export function requireCoordinatePair(
  latValue: unknown,
  lngValue: unknown,
  label: string
) {
  const lat = requireFiniteNumber(latValue, `${label} latitude`);
  const lng = requireFiniteNumber(lngValue, `${label} longitude`);
  if (!isValidCoordinate(lat, lng)) {
    throw new ApiError(
      "INVALID_REQUEST",
      `The ${label} coordinates are invalid.`,
      400
    );
  }
  return { lat, lng };
}

export function requireRideCategory(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError("INVALID_REQUEST", "Select a valid ride category.", 400);
  }
  const category = DEFAULT_RIDE_CATEGORIES.find(
    ({ rideCategory }) =>
      rideCategory.toLowerCase() === value.trim().toLowerCase()
  );
  if (!category) {
    throw new ApiError("INVALID_REQUEST", "Select a valid ride category.", 400);
  }
  return category.rideCategory;
}

export function requirePaymentMethod(value: unknown): PaymentMethod {
  if (typeof value !== "string") {
    throw new ApiError("INVALID_REQUEST", "Select a valid payment method.", 400);
  }
  const paymentMethod = value.trim().toLowerCase();
  if (
    paymentMethod !== "cash" &&
    paymentMethod !== "card" &&
    paymentMethod !== "wallet"
  ) {
    throw new ApiError("INVALID_REQUEST", "Select a valid payment method.", 400);
  }
  return paymentMethod;
}

export function requireDriverGenderPreference(
  value: unknown
): "female" | "male" | "either" {
  if (typeof value !== "string") {
    throw new ApiError(
      "INVALID_REQUEST",
      "Select a valid driver gender preference.",
      400
    );
  }
  const preference = value.trim().toLowerCase();
  if (
    preference !== "female" &&
    preference !== "male" &&
    preference !== "either"
  ) {
    throw new ApiError(
      "INVALID_REQUEST",
      "Select a valid driver gender preference.",
      400
    );
  }
  return preference;
}

export function requireAddress(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new ApiError("INVALID_REQUEST", `Enter a valid ${label}.`, 400);
  }
  const address = value.trim();
  if (!address || address.length > 240) {
    throw new ApiError(
      "INVALID_REQUEST",
      `${label} must be between 1 and 240 characters.`,
      400
    );
  }
  return address;
}

export function requireRouteDistance(
  distanceKm: number,
  straightLineKm: number
): number {
  if (
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0 ||
    distanceKm > 1000 ||
    distanceKm < straightLineKm * 0.85
  ) {
    throw new ApiError(
      "ROUTE_UNAVAILABLE",
      "A valid road route could not be calculated. Please choose different locations.",
      502
    );
  }
  return Number(distanceKm.toFixed(2));
}
