import { requirePassenger } from "@/lib/api/passenger";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import {
  isRecord,
  requireCoordinatePair,
  requireRideCategory,
  requireRouteDistance,
} from "@/lib/api/validation";
import { haversineDistanceKm } from "@/lib/geo";
import {
  computeAuthoritativeRouteMetrics,
  type RouteMetrics,
} from "@/lib/route-metrics";
import {
  calculateFareBreakdown,
  findRideCategory,
  mergeFareConfigRows,
  type FareConfigRow,
} from "@/lib/pricing";

export async function POST(request: Request) {
  try {
    const { supabase } = await requirePassenger(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body) || !isRecord(body.pickup) || !isRecord(body.destination)) {
      throw new ApiError("INVALID_REQUEST", "Pickup and destination details are required.", 400);
    }
    const pickup = requireCoordinatePair(body.pickup.lat, body.pickup.lng, "pickup");
    const destination = requireCoordinatePair(
      body.destination.lat,
      body.destination.lng,
      "destination"
    );
    const rideCategory = requireRideCategory(body.rideCategory);
    const straightLineKm = haversineDistanceKm(
      pickup.lat,
      pickup.lng,
      destination.lat,
      destination.lng
    );
    if (straightLineKm < 0.05) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Pickup and destination must be at least 50 meters apart.",
        400
      );
    }

    const { data: fareRows, error: fareError } = await supabase
      .from("ride_fare_configs")
      .select(
        "ride_category, ride_type, pricing_mode, base_fare, rate_per_km, description, sort_order, is_active"
      )
      .eq("is_active", true);
    if (fareError) {
      throw new ApiError("FARE_CONFIG_INVALID", "Ride pricing is temporarily unavailable.", 503, fareError);
    }

    let fareConfig;
    try {
      fareConfig = mergeFareConfigRows(fareRows as FareConfigRow[] | null);
    } catch (error) {
      throw new ApiError("FARE_CONFIG_INVALID", "Ride pricing is temporarily unavailable.", 503, error);
    }
    const category = findRideCategory(fareConfig, rideCategory);
    if (!category) {
      throw new ApiError("FARE_CONFIG_INVALID", "Ride pricing is temporarily unavailable.", 503);
    }

    let metrics: RouteMetrics;
    try {
      metrics = await computeAuthoritativeRouteMetrics(
        pickup.lat,
        pickup.lng,
        destination.lat,
        destination.lng
      );
      metrics.distanceKm = requireRouteDistance(metrics.distanceKm, straightLineKm);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        "ROUTE_UNAVAILABLE",
        "A valid road route could not be calculated. Please choose different locations.",
        502,
        error
      );
    }
    const fare = calculateFareBreakdown(category, metrics.distanceKm);
    return apiPrivateSuccess({
      estimate: {
        fare,
        durationMinutes: metrics.durationMinutes,
        routeCoordinates: metrics.routeCoordinates,
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/estimate");
  }
}
