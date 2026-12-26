import { NextRequest } from "next/server";
import { requirePassenger } from "@/lib/api/passenger";
import {
  isRecord,
  requireAddress,
  requireCoordinatePair,
  requireDriverGenderPreference,
  requirePaymentMethod,
  requireRideCategory,
  requireRouteDistance,
} from "@/lib/api/validation";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { resolvePassengerDriverPreference } from "@/lib/driver-eligibility";
import { haversineDistanceKm } from "@/lib/geo";
import {
  calculateFareBreakdown,
  findRideCategory,
  mergeFareConfigRows,
  type FareConfigRow,
} from "@/lib/pricing";
import type { RideRecord } from "@/lib/rides";

type RouteMetrics = {
  distanceKm: number;
  durationMinutes: number;
};

async function computeAuthoritativeRouteMetrics(
  pickupLat: number,
  pickupLng: number,
  destinationLat: number,
  destinationLng: number
): Promise<RouteMetrics> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${pickupLng},${pickupLat};${destinationLng},${destinationLat}` +
      "?overview=false";
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`Route provider returned HTTP ${response.status}.`);
    }

    const payload: unknown = await response.json();
    if (
      !isRecord(payload) ||
      payload.code !== "Ok" ||
      !Array.isArray(payload.routes)
    ) {
      throw new Error("Route provider returned an invalid route response.");
    }

    const route = payload.routes?.[0];
    if (
      !isRecord(route) ||
      typeof route.distance !== "number" ||
      !Number.isFinite(route.distance) ||
      route.distance <= 0 ||
      typeof route.duration !== "number" ||
      !Number.isFinite(route.duration) ||
      route.duration <= 0
    ) {
      throw new Error("Route provider returned invalid route metrics.");
    }

    const rawDistanceKm = route.distance / 1000;
    const durationMinutes = Math.max(1, Math.ceil(route.duration / 60));

    return { distanceKm: rawDistanceKm, durationMinutes };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await requirePassenger(request);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body) || !isRecord(body.pickup) || !isRecord(body.destination)) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Pickup and destination details are required.",
        400
      );
    }

    const pickupName = requireAddress(body.pickup.name, "pickup address");
    const destinationName = requireAddress(
      body.destination.name,
      "destination address"
    );
    const pickup = requireCoordinatePair(
      body.pickup.lat,
      body.pickup.lng,
      "pickup"
    );
    const destination = requireCoordinatePair(
      body.destination.lat,
      body.destination.lng,
      "destination"
    );
    const rideCategory = requireRideCategory(body.rideCategory);
    const paymentMethod = requirePaymentMethod(body.paymentMethod);
    const requestedPreference =
      body.driverGenderPreference !== undefined &&
      body.driverGenderPreference !== null &&
      body.driverGenderPreference !== ""
        ? requireDriverGenderPreference(body.driverGenderPreference)
        : undefined;

    const { data: passengerProfile, error: passengerProfileError } =
      await supabase
        .schema("public")
        .from("users")
        .select("gender")
        .eq("id", user.id)
        .maybeSingle();
    if (passengerProfileError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your passenger profile could not be verified.",
        500,
        passengerProfileError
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

    const { data: fareRows, error: fareConfigError } = await supabase
      .from("ride_fare_configs")
      .select(
        "ride_category, ride_type, pricing_mode, base_fare, rate_per_km, description, sort_order, is_active"
      )
      .eq("is_active", true);
    if (fareConfigError) {
      throw new ApiError(
        "FARE_CONFIG_INVALID",
        "Ride pricing is temporarily unavailable.",
        503,
        fareConfigError
      );
    }

    let categories;
    try {
      categories = mergeFareConfigRows(fareRows as FareConfigRow[] | null);
    } catch (configError) {
      throw new ApiError(
        "FARE_CONFIG_INVALID",
        "Ride pricing is temporarily unavailable.",
        503,
        configError
      );
    }

    const categoryConfig = findRideCategory(categories, rideCategory);
    if (!categoryConfig) {
      throw new ApiError(
        "FARE_CONFIG_INVALID",
        "Ride pricing is temporarily unavailable.",
        503
      );
    }

    let metrics: RouteMetrics;
    let distanceKm: number;
    try {
      metrics = await computeAuthoritativeRouteMetrics(
        pickup.lat,
        pickup.lng,
        destination.lat,
        destination.lng
      );
      distanceKm = requireRouteDistance(metrics.distanceKm, straightLineKm);
    } catch (routeError) {
      throw new ApiError(
        "ROUTE_UNAVAILABLE",
        "A valid road route could not be calculated. Please choose different locations.",
        502,
        routeError
      );
    }

    const fare = calculateFareBreakdown(categoryConfig, distanceKm);
    const { data: booking, error: insertError } = await supabase
      .from("rides")
      .insert({
        passenger_id: user.id,
        driver_id: null,
        vehicle_id: null,
        pickup_address: pickupName,
        pickup_latitude: pickup.lat,
        pickup_longitude: pickup.lng,
        destination_address: destinationName,
        destination_latitude: destination.lat,
        destination_longitude: destination.lng,
        ride_category: fare.rideCategory,
        ride_type: fare.rideType,
        driver_gender_preference: resolvedPreference.preference,
        distance_km: fare.distanceKm,
        rate_per_km: fare.ratePerKm,
        estimated_duration_minutes: metrics.durationMinutes,
        base_fare: fare.baseFare,
        additional_fare: fare.additionalFare,
        estimated_fare: fare.finalFare,
        final_fare: fare.finalFare,
        payment_method: paymentMethod,
        payment_status: "pending",
        status: "pending",
        requested_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (insertError || !booking) {
      throw new ApiError(
        "BOOKING_FAILED",
        "We could not confirm your booking. Please try again.",
        500,
        insertError
      );
    }

    return apiSuccess({ booking: booking as RideRecord }, 201);
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/book");
  }
}
