import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import {
  requireCoordinatePair,
  requireDriverGenderPreference,
  requireQueryNumber,
  requireRideCategory,
} from "@/lib/api/validation";
import { resolvePassengerDriverPreference } from "@/lib/driver-eligibility";

const DRIVER_STALE_MINUTES = 15;
const MAX_RADIUS_KM = 100;

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    const params = new URL(request.url).searchParams;
    const { lat, lng } = requireCoordinatePair(
      requireQueryNumber(params.get("lat"), "pickup latitude"),
      requireQueryNumber(params.get("lng"), "pickup longitude"),
      "pickup"
    );
    const radiusKm = requireQueryNumber(params.get("radiusKm"), "search radius");
    if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > MAX_RADIUS_KM) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Choose a search radius greater than 0 and no more than 100 km.",
        400
      );
    }
    const rideCategory = requireRideCategory(params.get("rideCategory"));
    const rawPreference = params.get("driverGenderPreference");
    const requestedPreference =
      rawPreference !== null && rawPreference.trim() !== ""
        ? requireDriverGenderPreference(rawPreference)
        : undefined;

    const { data: passengerProfile, error: profileError } = await supabase
      .schema("public")
      .from("users")
      .select("gender")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your passenger profile could not be verified.",
        500,
        profileError
      );
    }

    const resolvedPreference = resolvePassengerDriverPreference(
      passengerProfile?.gender ?? null,
      rideCategory,
      requestedPreference
    );
    if (!resolvedPreference.ok) {
      throw new ApiError("PASSENGER_REQUIRED", resolvedPreference.message, 403);
    }

    const { data, error } = await supabase.rpc(
      "get_nearby_approved_available_drivers_for_category",
      {
        p_lat: lat,
        p_lng: lng,
        p_radius_km: radiusKm,
        p_ride_category: rideCategory,
        p_stale_minutes: DRIVER_STALE_MINUTES,
        p_driver_gender_preference: resolvedPreference.preference,
      }
    );
    if (error) {
      throw new ApiError(
        "DRIVERS_UNAVAILABLE",
        "Nearby driver availability is temporarily unavailable.",
        503,
        error
      );
    }

    return apiSuccess({
      drivers: data ?? [],
      driverGenderPreference: resolvedPreference.preference,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/nearby");
  }
}
