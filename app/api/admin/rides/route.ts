import { requireAdmin } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

const RIDE_STATUSES = [
  "pending",
  "accepted",
  "ongoing",
  "completed",
  "cancelled",
] as const;
const RIDE_COLUMNS =
  "id, passenger_id, driver_id, status, pickup_address, destination_address, ride_category, ride_type, driver_gender_preference, payment_method, cancellation_reason, distance_km, final_fare, created_at, requested_at, accepted_at, started_at, completed_at, cancelled_at";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function filterStatus(query: ReturnType<typeof createRideQuery>, status: string) {
  return status === "all" ? query : query.eq("status", status);
}

function createRideQuery(supabase: Awaited<ReturnType<typeof requireAdmin>>["supabase"]) {
  return supabase.schema("public").from("rides").select(RIDE_COLUMNS);
}

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    const params = new URL(request.url).searchParams;
    const status = params.get("status") ?? "all";
    const search = (params.get("q") ?? "").trim().slice(0, 100);

    if (
      status !== "all" &&
      !RIDE_STATUSES.includes(status as (typeof RIDE_STATUSES)[number])
    ) {
      throw new ApiError("INVALID_REQUEST", "Invalid ride status filter.", 400);
    }

    let rides: Array<Record<string, unknown>>;
    if (!search) {
      const result = await filterStatus(
        createRideQuery(supabase),
        status
      )
        .order("created_at", { ascending: false })
        .limit(100);
      if (result.error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Rides could not be loaded.",
          500,
          result.error
        );
      }
      rides = result.data ?? [];
    } else if (UUID_PATTERN.test(search)) {
      const result = await filterStatus(
        createRideQuery(supabase).eq("id", search),
        status
      )
        .order("created_at", { ascending: false })
        .limit(100);
      if (result.error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Rides could not be loaded.",
          500,
          result.error
        );
      }
      rides = result.data ?? [];
    } else {
      const pattern = `%${escapeLikePattern(search)}%`;
      const [byName, byEmail] = await Promise.all([
        supabase
          .schema("public")
          .from("users")
          .select("id, full_name, email")
          .ilike("full_name", pattern)
          .limit(250),
        supabase
          .schema("public")
          .from("users")
          .select("id, full_name, email")
          .ilike("email", pattern)
          .limit(250),
      ]);
      if (byName.error || byEmail.error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Ride search could not be completed.",
          500,
          byName.error ?? byEmail.error
        );
      }

      const matchingUsers = new Map(
        [...(byName.data ?? []), ...(byEmail.data ?? [])]
          .filter(
            (profile) =>
              profile.full_name?.toLocaleLowerCase().includes(search.toLocaleLowerCase()) ||
              profile.email?.toLocaleLowerCase().includes(search.toLocaleLowerCase())
          )
          .map((profile) => [profile.id, profile])
      );
      const userIds = [...matchingUsers.keys()];
      if (userIds.length === 0) {
        rides = [];
      } else {
        const queryForUser = (column: "passenger_id" | "driver_id") =>
          filterStatus(createRideQuery(supabase).in(column, userIds), status)
            .order("created_at", { ascending: false })
            .limit(100);
        const [asPassenger, asDriver] = await Promise.all([
          queryForUser("passenger_id"),
          queryForUser("driver_id"),
        ]);
        if (asPassenger.error || asDriver.error) {
          throw new ApiError(
            "INTERNAL_ERROR",
            "Rides could not be loaded.",
            500,
            asPassenger.error ?? asDriver.error
          );
        }
        rides = [
          ...new Map(
            [...(asPassenger.data ?? []), ...(asDriver.data ?? [])].map((ride) => [
              ride.id,
              ride,
            ])
          ).values(),
        ].sort((first, second) =>
          String(second.created_at).localeCompare(String(first.created_at))
        );
      }
    }

    const relatedUserIds = [
      ...new Set(
        rides.flatMap((ride) =>
          [ride.passenger_id, ride.driver_id].filter(
            (id): id is string => typeof id === "string"
          )
        )
      ),
    ];
    let namesByUserId = new Map<string, string>();
    if (relatedUserIds.length > 0) {
      const { data: profiles, error: profilesError } = await supabase
        .schema("public")
        .from("users")
        .select("id, full_name")
        .in("id", relatedUserIds);
      if (profilesError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Ride participant names could not be loaded.",
          500,
          profilesError
        );
      }
      namesByUserId = new Map(
        (profiles ?? []).map((profile) => [profile.id, profile.full_name ?? ""])
      );
    }

    const limitedRides = rides.slice(0, 100);
    const limitedRideIds = limitedRides
      .map((ride) => ride.id)
      .filter((id): id is string => typeof id === "string");
    const completionRequestsByRide = new Map<string, Record<string, unknown>>();
    if (limitedRideIds.length > 0) {
      const { data: completionRows, error: completionError } = await supabase
        .schema("public")
        .from("ride_completion_requests")
        .select(
          "ride_id, status, driver_distance_meters, requested_at, confirmed_at, dispute_reason, disputed_at, resolution_notes, resolved_at"
        )
        .in("ride_id", limitedRideIds);
      if (!completionError && completionRows) {
        for (const row of completionRows) {
          if (typeof row.ride_id === "string") {
            completionRequestsByRide.set(row.ride_id, row);
          }
        }
      }
    }

    return apiSuccess({
      rides: limitedRides.map((ride) => ({
        ...ride,
        passengerName:
          typeof ride.passenger_id === "string"
            ? namesByUserId.get(ride.passenger_id) ?? ""
            : "",
        driverName:
          typeof ride.driver_id === "string"
            ? namesByUserId.get(ride.driver_id) ?? ""
            : "",
        completionRequest:
          typeof ride.id === "string"
            ? completionRequestsByRide.get(ride.id) ?? null
            : null,
      })),
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/rides");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "A valid ride resolution is required.", 400);
    }

    const rideId = requireUuid(body.rideId, "booking");
    const decision = body.decision;
    if (decision !== "complete" && decision !== "reject") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Choose either complete or reject for completion resolution.",
        400
      );
    }
    const notes =
      typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";

    const { data, error } = await supabase.rpc("admin_resolve_ride_completion", {
      p_ride_id: rideId,
      p_decision: decision,
      p_notes: notes,
    });

    if (error) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Ride completion dispute could not be resolved.",
        409,
        error
      );
    }

    return apiSuccess({ resolution: data });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/admin/rides");
  }
}
