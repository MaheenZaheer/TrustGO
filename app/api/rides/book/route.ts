import { NextRequest } from "next/server";
import { requirePassenger } from "@/lib/api/passenger";
import { createServiceRoleClient } from "@/lib/supabase/server";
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
import { enforceRateLimit } from "@/lib/api/rate-limit";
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
  routeCoordinates: Array<[number, number]>;
};

function isRouteCoordinates(value: unknown): value is Array<[number, number]> {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= 10_000 &&
    value.every(
      (coordinate) =>
        Array.isArray(coordinate) &&
        coordinate.length >= 2 &&
        typeof coordinate[0] === "number" &&
        Number.isFinite(coordinate[0]) &&
        coordinate[0] >= -180 &&
        coordinate[0] <= 180 &&
        typeof coordinate[1] === "number" &&
        Number.isFinite(coordinate[1]) &&
        coordinate[1] >= -90 &&
        coordinate[1] <= 90
    )
  );
}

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
      "?overview=full&geometries=geojson";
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
    const geometry = isRecord(route) ? route.geometry : null;
    if (
      !isRecord(route) ||
      typeof route.distance !== "number" ||
      !Number.isFinite(route.distance) ||
      route.distance <= 0 ||
      typeof route.duration !== "number" ||
      !Number.isFinite(route.duration) ||
      route.duration <= 0 ||
      !isRecord(geometry) ||
      !isRouteCoordinates(geometry.coordinates)
    ) {
      throw new Error("Route provider returned invalid route metrics.");
    }

    const rawDistanceKm = route.distance / 1000;
    const durationMinutes = Math.max(1, Math.ceil(route.duration / 60));

    return {
      distanceKm: rawDistanceKm,
      durationMinutes,
      routeCoordinates: geometry.coordinates,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await requirePassenger(request);
    enforceRateLimit({
      key: "rides:book",
      identifier: user.id,
      maxRequests: 20,
      windowMs: 60_000,
    });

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
    let proposedFare: number | null = null;
    if (
      body.proposedFare !== undefined &&
      body.proposedFare !== null &&
      body.proposedFare !== ""
    ) {
      const numericOffer =
        typeof body.proposedFare === "number"
          ? body.proposedFare
          : Number(body.proposedFare);
      if (
        !Number.isFinite(numericOffer) ||
        numericOffer <= 0 ||
        numericOffer > 1_000_000
      ) {
        throw new ApiError(
          "INVALID_REQUEST",
          "Enter a valid proposed fare amount in PKR.",
          400
        );
      }
      proposedFare = Math.round(numericOffer * 100) / 100;
    }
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
    let bookingClient;
    try {
      bookingClient = createServiceRoleClient();
    } catch (configurationError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Secure ride booking is not configured on the server.",
        503,
        configurationError
      );
    }

    const { data: booking, error: bookingError } = await bookingClient
      .schema("public")
      .rpc("create_ride_booking", {
        p_passenger_id: user.id,
        p_pickup_address: pickupName,
        p_pickup_latitude: pickup.lat,
        p_pickup_longitude: pickup.lng,
        p_destination_address: destinationName,
        p_destination_latitude: destination.lat,
        p_destination_longitude: destination.lng,
        p_ride_category: fare.rideCategory,
        p_driver_gender_preference: resolvedPreference.preference,
        p_distance_km: fare.distanceKm,
        p_estimated_duration_minutes: metrics.durationMinutes,
        p_route_coordinates: metrics.routeCoordinates,
        p_payment_method: paymentMethod,
      });

    if (bookingError?.code === "23505") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "You already have an active booking. Finish or cancel it before requesting another ride.",
        409,
        bookingError
      );
    }

    if (bookingError || !booking) {
      throw new ApiError(
        "BOOKING_FAILED",
        "We could not confirm your booking. Please try again.",
        500,
        bookingError
      );
    }

    const bookingRecord = (Array.isArray(booking) ? booking[0] : booking) as RideRecord;
    if (
      (bookingRecord.status !== undefined && bookingRecord.status !== "pending") ||
      (bookingRecord.driver_id !== undefined && bookingRecord.driver_id !== null)
    ) {
      console.error("[POST /api/rides/book] unexpected initial booking state", {
        rideId: bookingRecord.id,
        status: bookingRecord.status,
        driverId: bookingRecord.driver_id,
      });
    }

    if (proposedFare !== null && bookingRecord.id) {
      const { error: offerError } = await supabase
        .schema("public")
        .rpc("propose_ride_fare_offer", {
          p_ride_id: bookingRecord.id,
          p_amount: proposedFare,
          p_notes: "Initial passenger offer",
        });
      if (offerError) {
        console.error("[POST /api/rides/book] initial fare offer failed:", offerError);
      }
    }

    return apiSuccess({ booking: bookingRecord }, 201);
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/book");
  }
}
