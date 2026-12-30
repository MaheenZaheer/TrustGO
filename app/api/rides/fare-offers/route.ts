import { requireAuthenticatedUser } from "@/lib/api/auth";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import type { FareOfferRecord } from "@/lib/rides";

function parseOfferAmount(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 1_000_000) {
    throw new ApiError(
      "INVALID_REQUEST",
      "Enter a valid fare amount in PKR (greater than 0).",
      400
    );
  }
  return Math.round(numeric * 100) / 100;
}

function mapFareOfferRpcError(error: unknown): ApiError {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message ?? "")
      : "";
  const lower = message.toLowerCase();

  if (
    code === "42P01" ||
    code === "42703" ||
    code === "42883" ||
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    lower.includes("does not exist") ||
    lower.includes("schema cache")
  ) {
    return new ApiError(
      "INTERNAL_ERROR",
      "Fare negotiation is temporarily unavailable. Please try again shortly.",
      503,
      { code, message, details: error }
    );
  }
  if (lower.includes("locked")) {
    return new ApiError(
      "BOOKING_CONFLICT",
      "The fare for this ride is already locked and cannot be changed.",
      409,
      error
    );
  }
  if (lower.includes("own fare offer") || lower.includes("your own")) {
    return new ApiError(
      "INVALID_REQUEST",
      "You cannot accept or reject your own fare offer.",
      400,
      error
    );
  }
  if (lower.includes("eligible") || lower.includes("approved") || lower.includes("gender")) {
    return new ApiError(
      "DRIVER_REQUIRED",
      "You are not eligible to negotiate this ride.",
      403,
      error
    );
  }
  if (lower.includes("no longer pending") || lower.includes("already")) {
    return new ApiError(
      "BOOKING_CONFLICT",
      "This fare offer is no longer pending.",
      409,
      error
    );
  }
  if (lower.includes("not found") || lower.includes("participant")) {
    return new ApiError(
      "BOOKING_NOT_FOUND",
      "This ride or fare offer could not be accessed.",
      404,
      error
    );
  }
  if (code === "42501") {
    return new ApiError(
      "INVALID_REQUEST",
      "You do not have permission to submit this fare offer for this ride.",
      403,
      error
    );
  }

  return new ApiError(
    "BOOKING_CONFLICT",
    "The fare offer could not be processed.",
    409,
    error
  );
}

export async function GET(request: Request) {
  try {
    const { supabase, user, profile } = await requireAuthenticatedUser(request);
    const rideId = requireUuid(
      new URL(request.url).searchParams.get("rideId"),
      "booking"
    );

    const { data: ride, error: rideError } = await supabase
      .schema("public")
      .from("rides")
      .select(
        "id, passenger_id, driver_id, status, estimated_fare, final_fare, agreed_fare, fare_locked_at"
      )
      .eq("id", rideId)
      .maybeSingle();

    if (rideError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Fare negotiation details could not be loaded.",
        500,
        rideError
      );
    }
    if (!ride) {
      throw new ApiError("BOOKING_NOT_FOUND", "Ride not found.", 404);
    }

    const canView =
      profile.role === "admin" ||
      ride.passenger_id === user.id ||
      ride.driver_id === user.id ||
      (profile.role === "driver" &&
        ride.status === "pending" &&
        ride.driver_id === null);

    if (!canView) {
      throw new ApiError("INVALID_REQUEST", "You cannot access this ride's fare offers.", 403);
    }

    const { data: offers, error: offersError } = await supabase
      .schema("public")
      .from("ride_fare_offers")
      .select(
        "id, ride_id, proposer_id, proposer_role, amount, currency, status, notes, responded_by, responded_at, expires_at, created_at"
      )
      .eq("ride_id", rideId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (offersError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Fare offers could not be loaded.",
        500,
        offersError
      );
    }

    return apiPrivateSuccess({
      offers: (offers ?? []) as FareOfferRecord[],
      rideFare: {
        ride_id: ride.id,
        status: ride.status,
        estimated_fare: ride.estimated_fare,
        final_fare: ride.final_fare,
        agreed_fare: ride.agreed_fare ?? null,
        fare_locked_at: ride.fare_locked_at ?? null,
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/fare-offers");
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, user, profile } = await requireAuthenticatedUser(request);
    if (profile.role !== "passenger" && profile.role !== "driver") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Only passengers and drivers can propose ride fares.",
        403
      );
    }

    enforceRateLimit({
      key: "rides:fare-offers:post",
      identifier: user.id,
      maxRequests: 25,
      windowMs: 60_000,
    });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "A valid fare offer is required.", 400);
    }

    const rideId = requireUuid(body.rideId, "booking");
    const amount = parseOfferAmount(body.amount);
    const notes =
      typeof body.notes === "string" ? body.notes.trim().slice(0, 240) : null;

    const { data, error } = await supabase
      .schema("public")
      .rpc("propose_ride_fare_offer", {
        p_ride_id: rideId,
        p_amount: amount,
        p_notes: notes,
      });

    if (error) {
      throw mapFareOfferRpcError(error);
    }

    return apiPrivateSuccess({ offer: data }, 201);
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/fare-offers");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, user, profile } = await requireAuthenticatedUser(request);
    if (profile.role !== "passenger" && profile.role !== "driver") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Only passengers and drivers can respond to fare offers.",
        403
      );
    }

    enforceRateLimit({
      key: "rides:fare-offers:patch",
      identifier: user.id,
      maxRequests: 25,
      windowMs: 60_000,
    });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "A valid fare offer response is required.", 400);
    }

    const offerId = requireUuid(body.offerId, "offer ID");
    const decision = body.decision;
    if (decision !== "accepted" && decision !== "rejected") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Decision must be accepted or rejected.",
        400
      );
    }

    const { data, error } = await supabase
      .schema("public")
      .rpc("respond_ride_fare_offer", {
        p_offer_id: offerId,
        p_decision: decision,
      });

    if (error) {
      throw mapFareOfferRpcError(error);
    }

    return apiPrivateSuccess({ result: data });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/rides/fare-offers");
  }
}
