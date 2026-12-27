"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PaginationControls } from "@/components/portal-ui";
import { readApiResponse } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import {
  formatCurrencyPkr,
  getStatusBadgeClasses,
  getStatusLabel,
  isActiveRideStatus,
  type AssignedDriverDetails,
  type RideRecord,
} from "@/lib/rides";

type StatusFilter = "all" | "active" | "completed" | "cancelled";
const PAGE_SIZE = 8;

export default function PassengerRidesPage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [userId, setUserId] = useState("");
  const [accountRole, setAccountRole] = useState<string | null>(null);
  const [rides, setRides] = useState<RideRecord[]>([]);
  const [driversByRide, setDriversByRide] = useState<
    Record<string, AssignedDriverDetails>
  >({});
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadDriverDetails = useCallback(
    async (rideList: RideRecord[]) => {
      const assigned = rideList.filter((ride) => Boolean(ride.driver_id));
      if (assigned.length === 0) return;

      const entries = await Promise.all(
        assigned.map(async (ride) => {
          try {
            const params = new URLSearchParams({ rideId: ride.id });
            const response = await fetch(`/api/rides/driver?${params}`, {
              cache: "no-store",
            });
            const result = await readApiResponse<{
              driver: AssignedDriverDetails | null;
            }>(response);
            return result.driver
              ? ([ride.id, result.driver] as const)
              : null;
          } catch {
            setError("Assigned driver details are temporarily unavailable.");
            return null;
          }
        })
      );

      setDriversByRide((prev) => {
        const next = { ...prev };
        for (const entry of entries) {
          if (entry) next[entry[0]] = entry[1];
        }
        return next;
      });
    },
    []
  );

  const loadRides = useCallback(
    async () => {
      setLoading(true);
      setError("");

      try {
        const response = await fetch("/api/rides", { cache: "no-store" });
        const result = await readApiResponse<{ rides: RideRecord[] }>(response);
        const loaded = result.rides;
        setRides(loaded);
        void loadDriverDetails(loaded);
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Your bookings could not be loaded. Please try again."
        );
      } finally {
        setLoading(false);
      }
    },
    [loadDriverDetails]
  );

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const { data, error: authError } = await supabase.auth.getUser();
        if (!active) return;

        if (authError || !data.user) {
          router.replace("/login");
          return;
        }

        const meResponse = await fetch("/api/auth/me", { cache: "no-store" });
        const meResult = await readApiResponse<{
          profile: { id: string; role: string };
        }>(meResponse);
        if (!active) return;

        setAccountRole(meResult.profile.role);
        if (meResult.profile.role !== "passenger") {
          setLoading(false);
          return;
        }

        setUserId(data.user.id);
        await loadRides();
      } catch (initError) {
        if (active) {
          setError(
            initError instanceof Error
              ? initError.message
              : "Could not verify your passenger account."
          );
          setLoading(false);
        }
      }
    }

    void init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) {
        router.replace("/login");
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [supabase, router, loadRides]);

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`passenger-history-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "rides",
          filter: `passenger_id=eq.${userId}`,
        },
        (payload) => {
          const updated = payload.new as RideRecord | undefined;
          if (!updated || !updated.id) {
            void loadRides();
            return;
          }
          setRides((prev) => {
            const exists = prev.some((item) => item.id === updated.id);
            const next = exists
              ? prev.map((item) => (item.id === updated.id ? updated : item))
              : [updated, ...prev];
            return next.sort(
              (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
            );
          });
          if (updated.driver_id) {
            void loadDriverDetails([updated]);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, userId, loadRides, loadDriverDetails]);

  async function handleCancel(rideId: string) {
    setError("");
    setMessage("");
    setCancellingId(rideId);

    try {
      const response = await fetch("/api/rides/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId }),
      });
      const { booking: updated } = await readApiResponse<{
        booking: RideRecord;
      }>(response);
      setRides((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      setMessage(`Booking ${updated.id} was cancelled.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to cancel booking."
      );
    } finally {
      setCancellingId(null);
    }
  }

  const filteredRides = useMemo(() => {
    if (filter === "active") {
      return rides.filter((ride) => isActiveRideStatus(ride.status));
    }
    if (filter === "completed") {
      return rides.filter((ride) => ride.status === "completed");
    }
    if (filter === "cancelled") {
      return rides.filter((ride) => ride.status === "cancelled");
    }
    return rides;
  }, [rides, filter]);

  const filterCounts = useMemo(
    () => ({
      all: rides.length,
      active: rides.filter((ride) => isActiveRideStatus(ride.status)).length,
      completed: rides.filter((ride) => ride.status === "completed").length,
      cancelled: rides.filter((ride) => ride.status === "cancelled").length,
    }),
    [rides]
  );

  const visibleRides = filteredRides.slice(
    (page - 1) * PAGE_SIZE,
    page * PAGE_SIZE
  );

  if (!loading && accountRole && accountRole !== "passenger") {
    const portalHref =
      accountRole === "driver"
        ? "/driver"
        : accountRole === "admin"
          ? "/admin"
          : "/login";
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7fbf9] px-4 text-[#183b38]">
        <div className="w-full max-w-md rounded-2xl border border-[#dcece5] bg-white p-6 text-center shadow-sm">
          <p className="text-xs font-bold uppercase tracking-widest text-[#078879]">
            TrustGO Role Protection
          </p>
          <h1 className="mt-2 text-xl font-extrabold">Passenger Bookings Only</h1>
          <p className="mt-2 text-sm text-[#607a75]">
            Your signed-in account has the &ldquo;{accountRole}&rdquo; role.
          </p>
          <Link
            href={portalHref}
            className="mt-5 inline-block rounded-xl bg-[#078879] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#066e62]"
          >
            Go to your portal →
          </Link>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7fbf9] text-[#183b38]">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              href="/passenger"
              className="text-sm font-semibold text-[#078879] hover:underline"
            >
              ← Back to Passenger Dashboard
            </Link>
            <h1 className="mt-2 text-2xl font-extrabold sm:text-3xl">
              My Bookings & Ride History
            </h1>
            <p className="mt-1 text-sm text-[#607a75]">
              Live status updates, fare breakdown, and assigned driver details for your TrustGO bookings.
            </p>
          </div>

          <Link
            href="/passenger"
            className="rounded-xl bg-[#078879] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#066e62]"
          >
            + Book New Ride
          </Link>
        </header>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {message && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-[#b8ddd0] bg-[#e0f2eb] p-4 text-sm text-[#066e62]"
          >
            {message}
          </div>
        )}

        {/* Filter Tabs */}
        <div className="mb-5 flex flex-wrap gap-2">
          {(
            [
              { key: "all", label: "All Bookings" },
              { key: "active", label: "Active" },
              { key: "completed", label: "Completed" },
              { key: "cancelled", label: "Cancelled" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setPage(1);
                setFilter(tab.key);
              }}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                filter === tab.key
                  ? "bg-[#078879] text-white"
                  : "border border-[#dcece5] bg-white text-[#52716c] hover:border-[#078879]"
              }`}
            >
              {tab.label} ({filterCounts[tab.key]})
            </button>
          ))}
        </div>

        {loading ? (
          <div className="rounded-2xl border border-[#dcece5] bg-white p-8 text-center text-sm text-[#607a75]">
            Loading your bookings from Supabase...
          </div>
        ) : filteredRides.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#cce8df] bg-white p-8 text-center">
            <p className="font-semibold text-[#183b38]">
              No bookings found for this filter.
            </p>
            <p className="mt-1 text-sm text-[#607a75]">
              Book a ride from the Passenger Dashboard to see it tracked here.
            </p>
            <Link
              href="/passenger"
              className="mt-4 inline-block rounded-xl bg-[#078879] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#066e62]"
            >
              Go to Book a Ride
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleRides.map((ride) => {
              const driver = driversByRide[ride.id];
              return (
                <article
                  key={ride.id}
                  className="rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-extrabold">
                          {ride.ride_category || ride.ride_type}
                        </h2>
                        <span
                          className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${getStatusBadgeClasses(
                            ride.status
                          )}`}
                        >
                          {getStatusLabel(ride.status)}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-[#718c85]">
                        Booking ID: {ride.id}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#718c85]">
                        {ride.final_fare != null ? "Final fare" : "Estimated fare"}
                      </p>
                      <p className="text-xl font-extrabold text-[#078879]">
                        {formatCurrencyPkr(
                          ride.final_fare ?? ride.estimated_fare
                        )}
                      </p>
                      <p className="text-xs text-[#718c85]">
                        {new Date(
                          ride.requested_at || ride.created_at
                        ).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div className="space-y-1.5 rounded-xl bg-[#f7fbf9] p-3.5 text-sm">
                      <p className="break-words">
                        <span className="font-semibold text-[#078879]">
                          Pickup:
                        </span>{" "}
                        {ride.pickup_address}
                      </p>
                      <p className="break-words">
                        <span className="font-semibold text-rose-600">
                          Destination:
                        </span>{" "}
                        {ride.destination_address}
                      </p>
                      <div className="flex flex-wrap gap-3 pt-1 text-xs text-[#607a75]">
                        <span>
                          Distance:{" "}
                          {ride.distance_km != null
                            ? `${ride.distance_km} km`
                            : "—"}
                        </span>
                        <span>
                          Duration:{" "}
                          {ride.estimated_duration_minutes != null
                            ? `${ride.estimated_duration_minutes} min`
                            : "—"}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5 rounded-xl bg-[#f7fbf9] p-3.5 text-xs text-[#52716c]">
                      <div className="flex justify-between">
                        <span>Base fare</span>
                        <span className="font-semibold text-[#183b38]">
                          {formatCurrencyPkr(ride.base_fare)}
                        </span>
                      </div>
                      {ride.rate_per_km != null && (
                        <div className="flex justify-between">
                          <span>Rate per kilometre</span>
                          <span className="font-semibold text-[#183b38]">
                            {formatCurrencyPkr(ride.rate_per_km)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span>Additional / distance fare</span>
                        <span className="font-semibold text-[#183b38]">
                          {formatCurrencyPkr(ride.additional_fare)}
                        </span>
                      </div>
                      {ride.payment_method && ride.payment_method !== "cash" && (
                        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                          This payment method was recorded with the ride. Card and wallet processing are not connected, and no online payment was charged by TrustGO.
                        </p>
                      )}
                      <div className="flex justify-between">
                        <span>Payment method & status</span>
                        <span className="font-semibold uppercase text-[#183b38]">
                          {ride.payment_method || "cash"} •{" "}
                          {ride.payment_status || "pending"}
                        </span>
                      </div>
                      {ride.driver_gender_preference && (
                        <div className="flex justify-between">
                          <span>Driver gender matching</span>
                          <span className="font-semibold capitalize text-[#183b38]">
                            {ride.driver_gender_preference}
                          </span>
                        </div>
                      )}
                      {ride.cancellation_reason && (
                        <div className="flex justify-between text-rose-700">
                          <span>Cancellation reason</span>
                          <span className="font-semibold">{ride.cancellation_reason}</span>
                        </div>
                      )}
                      {driver ? (
                        <div className="mt-2 border-t border-[#e3eee9] pt-2 text-[#183b38]">
                          <p className="font-bold">
                            Driver: {driver.full_name}
                            {driver.phone ? ` (${driver.phone})` : ""}
                          </p>
                          <p className="text-[#52716c]">
                            {[
                              driver.vehicle_type,
                              driver.color,
                              driver.make,
                              driver.model,
                            ]
                              .filter(Boolean)
                              .join(" • ")}
                            {driver.registration_number
                              ? ` • ${driver.registration_number}`
                              : ""}
                          </p>
                        </div>
                      ) : (
                        <p className="pt-1 text-[#718c85]">
                          Driver: Not assigned yet
                        </p>
                      )}
                    </div>
                  </div>

                  {(ride.status === "pending" || ride.status === "accepted") && (
                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleCancel(ride.id)}
                        disabled={cancellingId === ride.id}
                        className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                      >
                        {cancellingId === ride.id
                          ? "Cancelling..."
                          : "Cancel Booking"}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
            <div className="overflow-hidden rounded-2xl border border-[#dcece5] bg-white shadow-sm">
              <PaginationControls
                page={page}
                pageSize={PAGE_SIZE}
                total={filteredRides.length}
                onPageChange={setPage}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
