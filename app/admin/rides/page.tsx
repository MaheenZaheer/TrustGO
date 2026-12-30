"use client";

import { useEffect, useState } from "react";
import { PageHeading, PaginationControls } from "@/components/portal-ui";
import { getStatusBadgeClasses, getStatusLabel } from "@/lib/rides";

type AdminRide = {
  id: string;
  status: string;
  pickup_address: string | null;
  destination_address: string | null;
  ride_category: string | null;
  ride_type: string | null;
  driver_gender_preference?: string | null;
  payment_method?: string | null;
  cancellation_reason?: string | null;
  distance_km: number | null;
  final_fare: number | null;
  created_at: string;
  requested_at: string | null;
  accepted_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  passengerName: string;
  driverName: string;
  completionRequest?: {
    ride_id: string;
    status: string;
    driver_distance_meters: number | null;
    requested_at: string | null;
    dispute_reason?: string | null;
    disputed_at?: string | null;
    resolution_notes?: string | null;
    resolved_at?: string | null;
  } | null;
};

const STATUSES = ["pending", "accepted", "ongoing", "completed", "cancelled"];
const PAGE_SIZE = 8;

function formatTimestamp(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

export default function AdminRidesPage() {
  const [rides, setRides] = useState<AdminRide[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [busyRideId, setBusyRideId] = useState<string | null>(null);
  const [resolutionNotesByRide, setResolutionNotesByRide] = useState<Record<string, string>>({});
  const [reloadTick, setReloadTick] = useState(0);
  const [page, setPage] = useState(1);
  const visibleRides = rides.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    async function loadRides() {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ q: debouncedSearch, status });
      try {
        const response = await fetch(`/api/admin/rides?${params}`, {
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error?.message ?? "Ride records could not be loaded.");
        }
        if (!cancelled) setRides(result.data.rides as AdminRide[]);
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Ride records could not be loaded."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadRides();
    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, status, reloadTick]);

  async function handleResolveCompletion(
    rideId: string,
    decision: "complete" | "reject"
  ) {
    setBusyRideId(rideId);
    setError("");
    setActionMessage("");
    try {
      const response = await fetch("/api/admin/rides", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rideId,
          decision,
          notes: resolutionNotesByRide[rideId] ?? "",
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(
          result.error?.message ?? "Completion request could not be resolved."
        );
      }
      setActionMessage(
        decision === "complete"
          ? `Ride ${rideId} marked completed by administrator.`
          : `Completion request for ride ${rideId} rejected.`
      );
      setReloadTick((prev) => prev + 1);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Completion request could not be resolved."
      );
    } finally {
      setBusyRideId(null);
    }
  }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeading
        eyebrow="Journey operations"
        title="Ride records"
        description="Review active journeys, completed rides, and lifecycle timestamps."
      />

      <section aria-label="Ride filters" className="tg-card mb-5 grid gap-3 p-4 sm:grid-cols-2">
        <label className="text-sm font-semibold text-[#1B554B]">
          Search ride ID or passenger/driver name or email
          <input
            value={search}
            onChange={(event) => {
              setPage(1);
              setSearch(event.target.value);
            }}
            maxLength={100}
            className="mt-1 block w-full rounded-xl border border-[#D7E3E5] px-3 py-2 font-normal outline-none focus:border-[#1B554B]"
            placeholder="Search ride records"
          />
        </label>
        <label className="text-sm font-semibold text-[#1B554B]">
          Ride status
          <select
            value={status}
            onChange={(event) => {
              setPage(1);
              setStatus(event.target.value);
            }}
            className="mt-1 block w-full rounded-xl border border-[#D7E3E5] px-3 py-2 font-normal outline-none focus:border-[#1B554B]"
          >
            <option value="all">All statuses</option>
            {STATUSES.map((rideStatus) => (
              <option key={rideStatus} value={rideStatus}>
                {rideStatus}
              </option>
            ))}
          </select>
        </label>
      </section>

      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}
      {actionMessage && (
        <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
          {actionMessage}
        </p>
      )}
      <section aria-label="Ride records" className="space-y-4">
        {loading ? (
          <p className="rounded-xl border border-gray-100 bg-white p-6 text-gray-500">
            Loading rides…
          </p>
        ) : rides.length === 0 ? (
          <p className="rounded-xl border border-gray-100 bg-white p-6 text-gray-500">
            No matching rides found.
          </p>
        ) : (
          visibleRides.map((ride) => (
            <article
              key={ride.id}
              className="tg-card p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="break-all font-bold text-[#010202]">
                    Ride {ride.id}
                  </h2>
                  <span
                    className={`mt-1 inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getStatusBadgeClasses(
                      ride.status
                    )}`}
                  >
                    {getStatusLabel(ride.status)}
                  </span>
                </div>
                <p className="font-extrabold text-[#1B554B]">
                  PKR {Number(ride.final_fare ?? 0).toLocaleString()}
                </p>
              </div>
              <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="font-medium text-gray-500">Pickup</dt>
                  <dd className="mt-1 text-gray-800">{ride.pickup_address || "—"}</dd>
                </div>
                <div>
                  <dt className="font-medium text-gray-500">Destination</dt>
                  <dd className="mt-1 text-gray-800">{ride.destination_address || "—"}</dd>
                </div>
                <div>
                  <dt className="font-medium text-gray-500">Passenger / driver</dt>
                  <dd className="mt-1 text-gray-800">
                    {ride.passengerName || "—"} / {ride.driverName || "Unassigned"}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-gray-500">Category / distance</dt>
                  <dd className="mt-1 text-gray-800">
                    {ride.ride_category || ride.ride_type || "—"} /{" "}
                    {ride.distance_km == null ? "—" : `${ride.distance_km} km`}
                    {ride.driver_gender_preference
                      ? ` · Pref: ${ride.driver_gender_preference}`
                      : ""}
                    {ride.payment_method
                      ? ` · ${ride.payment_method.toUpperCase()}`
                      : ""}
                  </dd>
                </div>
                {ride.cancellation_reason && (
                  <div className="sm:col-span-2">
                    <dt className="font-medium text-rose-700">Cancellation reason</dt>
                    <dd className="mt-1 text-rose-800">{ride.cancellation_reason}</dd>
                  </div>
                )}
                <div className="sm:col-span-2">
                  <dt className="font-medium text-gray-500">Lifecycle timestamps</dt>
                  <dd className="mt-1 grid gap-x-4 gap-y-1 text-gray-700 sm:grid-cols-2">
                    <span>Created: {formatTimestamp(ride.created_at)}</span>
                    <span>Requested: {formatTimestamp(ride.requested_at)}</span>
                    <span>Accepted: {formatTimestamp(ride.accepted_at)}</span>
                    <span>Started: {formatTimestamp(ride.started_at)}</span>
                    <span>Completed: {formatTimestamp(ride.completed_at)}</span>
                    <span>Cancelled: {formatTimestamp(ride.cancelled_at)}</span>
                  </dd>
                </div>
              </dl>
              {ride.completionRequest &&
                (ride.completionRequest.status === "pending" ||
                  ride.completionRequest.status === "disputed") && (
                  <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs">
                    <p className="font-bold text-amber-900">
                      Completion{" "}
                      {ride.completionRequest.status === "disputed"
                        ? "Dispute"
                        : "Request"}{" "}
                      ({ride.completionRequest.status})
                    </p>
                    {ride.completionRequest.dispute_reason && (
                      <p className="mt-1 text-amber-800">
                        Reason: {ride.completionRequest.dispute_reason}
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={resolutionNotesByRide[ride.id] ?? ""}
                        onChange={(e) =>
                          setResolutionNotesByRide((prev) => ({
                            ...prev,
                            [ride.id]: e.target.value,
                          }))
                        }
                        placeholder="Resolution notes (optional)"
                        className="min-w-[200px] flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-[#1B554B]"
                      />
                      <button
                        type="button"
                        disabled={busyRideId === ride.id}
                        onClick={() =>
                          void handleResolveCompletion(ride.id, "complete")
                        }
                        className="rounded-lg bg-[#1B554B] px-3 py-1.5 font-bold text-white hover:bg-[#123F37] disabled:opacity-50"
                      >
                        Approve & Complete
                      </button>
                      <button
                        type="button"
                        disabled={busyRideId === ride.id}
                        onClick={() =>
                          void handleResolveCompletion(ride.id, "reject")
                        }
                        className="rounded-lg border border-red-200 bg-white px-3 py-1.5 font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        Reject Request
                      </button>
                    </div>
                  </div>
                )}
            </article>
          ))
        )}
      </section>
      <PaginationControls
        page={page}
        pageSize={PAGE_SIZE}
        total={rides.length}
        onPageChange={setPage}
      />
      {!loading && rides.length === 100 && (
        <p className="mt-4 text-xs text-gray-500">
          Showing the latest 100 matching rides.
        </p>
      )}
    </div>
  );
}
