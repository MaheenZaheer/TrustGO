import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  estimateFallbackDurationMinutes,
  haversineDistanceKm,
  isValidCoordinate,
} from "@/lib/geo";
import {
  calculateFareBreakdown,
  DEFAULT_RIDE_CATEGORIES,
  findRideCategory,
  mergeFareConfigRows,
  type FareConfigRow,
  type PaymentMethod,
} from "@/lib/pricing";

type BookRidePayload = {
  pickup?: {
    name?: unknown;
    lat?: unknown;
    lng?: unknown;
  };
  destination?: {
    name?: unknown;
    lat?: unknown;
    lng?: unknown;
  };
  rideCategory?: unknown;
  paymentMethod?: unknown;
};

const ALLOWED_PAYMENT_METHODS: PaymentMethod[] = ["cash", "card", "wallet"];

async function computeAuthoritativeRouteMetrics(
  pickupLat: number,
  pickupLng: number,
  destLat: number,
  destLng: number
): Promise<{ distanceKm: number; durationMinutes: number }> {
  const straightKm = haversineDistanceKm(pickupLat, pickupLng, destLat, destLng);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    const osrmUrl =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${pickupLng},${pickupLat};${destLng},${destLat}` +
      `?overview=false`;

    const response = await fetch(osrmUrl, {
      signal: controller.signal,
      cache: "no-store",
    });

    clearTimeout(timer);

    if (response.ok) {
      const json = (await response.json()) as {
        routes?: Array<{ distance?: number; duration?: number }>;
      };
      const route = json.routes?.[0];
      if (
        route &&
        typeof route.distance === "number" &&
        Number.isFinite(route.distance) &&
        route.distance > 0
      ) {
        const distanceKm = Number((route.distance / 1000).toFixed(2));
        const durationMinutes =
          typeof route.duration === "number" && Number.isFinite(route.duration)
            ? Math.max(1, Math.ceil(route.duration / 60))
            : estimateFallbackDurationMinutes(distanceKm);
        return { distanceKm, durationMinutes };
      }
    }
  } catch {
    // Fall back to conservative road-factor estimate if OSRM is unreachable.
  }

  const fallbackDistanceKm = Number(Math.max(0.1, straightKm * 1.25).toFixed(2));
  return {
    distanceKm: fallbackDistanceKm,
    durationMinutes: estimateFallbackDurationMinutes(fallbackDistanceKm),
  };
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Authentication required. Please log in to book a ride." },
        { status: 401 }
      );
    }

    const body = (await request.json().catch(() => null)) as BookRidePayload | null;
    if (!body || !body.pickup || !body.destination) {
      return NextResponse.json(
        { error: "Pickup and destination details are required." },
        { status: 400 }
      );
    }

    const pickupName =
      typeof body.pickup.name === "string" ? body.pickup.name.trim() : "";
    const destinationName =
      typeof body.destination.name === "string"
        ? body.destination.name.trim()
        : "";

    const pickupLat = Number(body.pickup.lat);
    const pickupLng = Number(body.pickup.lng);
    const destLat = Number(body.destination.lat);
    const destLng = Number(body.destination.lng);

    if (!pickupName || !destinationName) {
      return NextResponse.json(
        { error: "Pickup and destination names cannot be empty." },
        { status: 400 }
      );
    }

    if (
      !isValidCoordinate(pickupLat, pickupLng) ||
      !isValidCoordinate(destLat, destLng)
    ) {
      return NextResponse.json(
        { error: "Invalid pickup or destination coordinates." },
        { status: 400 }
      );
    }

    const straightKm = haversineDistanceKm(pickupLat, pickupLng, destLat, destLng);
    if (straightKm < 0.05) {
      return NextResponse.json(
        { error: "Pickup and destination must be at least 50 meters apart." },
        { status: 400 }
      );
    }

    const requestedCategory =
      typeof body.rideCategory === "string" ? body.rideCategory.trim() : "";
    if (!requestedCategory) {
      return NextResponse.json(
        { error: "Please select a valid ride category." },
        { status: 400 }
      );
    }

    const requestedPayment =
      typeof body.paymentMethod === "string"
        ? body.paymentMethod.trim().toLowerCase()
        : "cash";
    const paymentMethod: PaymentMethod = ALLOWED_PAYMENT_METHODS.includes(
      requestedPayment as PaymentMethod
    )
      ? (requestedPayment as PaymentMethod)
      : "cash";

    // Ensure user profile exists and is active in public.users
    const { data: userProfile, error: profileError } = await supabase
      .from("users")
      .select("id, role, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      return NextResponse.json(
        { error: `Could not verify passenger account: ${profileError.message}` },
        { status: 500 }
      );
    }

    if (!userProfile) {
      const metadata = user.user_metadata ?? {};
      const metaRole =
        metadata.role === "driver" ? "driver" : "passenger";
      const { error: createUserError } = await supabase.from("users").insert({
        id: user.id,
        email: user.email ?? "",
        full_name:
          typeof metadata.full_name === "string" && metadata.full_name.trim()
            ? metadata.full_name.trim()
            : user.email?.split("@")[0] ?? "TrustGO User",
        phone: typeof metadata.phone === "string" ? metadata.phone.trim() : "",
        role: metaRole,
        is_active: true,
      });

      if (createUserError) {
        return NextResponse.json(
          { error: `Account profile setup required: ${createUserError.message}` },
          { status: 403 }
        );
      }
    } else if (!userProfile.is_active) {
      return NextResponse.json(
        { error: "Your account is currently inactive." },
        { status: 403 }
      );
    }

    // Load configurable pricing rules from Supabase (with safe fallback)
    const { data: fareRows } = await supabase
      .from("ride_fare_configs")
      .select(
        "ride_category, ride_type, pricing_mode, base_fare, rate_per_km, description, sort_order, is_active"
      )
      .eq("is_active", true);

    const categories =
      fareRows && fareRows.length > 0
        ? mergeFareConfigRows(fareRows as FareConfigRow[])
        : DEFAULT_RIDE_CATEGORIES;

    const categoryConfig = findRideCategory(categories, requestedCategory);
    if (!categoryConfig) {
      return NextResponse.json(
        { error: `Unknown ride category "${requestedCategory}".` },
        { status: 400 }
      );
    }

    // Recompute authoritative distance & fare on the server so frontend tampering has zero effect
    const { distanceKm, durationMinutes } =
      await computeAuthoritativeRouteMetrics(
        pickupLat,
        pickupLng,
        destLat,
        destLng
      );

    const fare = calculateFareBreakdown(categoryConfig, distanceKm);

    const { data: insertedRide, error: insertError } = await supabase
      .from("rides")
      .insert({
        passenger_id: user.id,
        driver_id: null,
        vehicle_id: null,
        pickup_address: pickupName,
        pickup_latitude: pickupLat,
        pickup_longitude: pickupLng,
        destination_address: destinationName,
        destination_latitude: destLat,
        destination_longitude: destLng,
        ride_category: fare.rideCategory,
        ride_type: fare.rideType,
        distance_km: fare.distanceKm,
        estimated_duration_minutes: durationMinutes,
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

    if (insertError || !insertedRide) {
      return NextResponse.json(
        {
          error:
            insertError?.message ||
            "Booking could not be confirmed in Supabase.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ booking: insertedRide }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unexpected error while creating booking.",
      },
      { status: 500 }
    );
  }
}
