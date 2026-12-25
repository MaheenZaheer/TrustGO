"use client";

import { useEffect, useState } from "react";
import { getStatusBadgeClasses, getStatusLabel } from "@/lib/rides";

type AdminRide = {
  id: string;
  status: string;
  pickup_address: string | null;
  destination_address: string | null;
  ride_category: string | null;
  ride_type: string | null;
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
};

const STATUSES = ["pending", "accepted", "ongoing", "completed", "cancelled"];

function formatTimestamp(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

export default function AdminRidesPage() {
  const [rides, setRides] = useState<AdminRide[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function loadRides() {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ q: search, status });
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
  }, [search, status]);

  return (
    <div className="mx-auto max-w-7xl">
      <header className="mb-6">
        <h1 className="text-3xl font-extrabold text-[#183b38]">Ride records</h1>
        <p className="mt-1 text-sm text-[#607a75]">
          Read-only ride history, active monitoring, and lifecycle timestamps.
        </p>
      </header>

      <section className="mb-5 grid gap-3 rounded-2xl border border-[#dcece5] bg-white p-4 sm:grid-cols-2">
        <label className="text-sm font-semibold text-[#315b55]">
          Search ride ID or passenger/driver name or email
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            maxLength={100}
            className="mt-1 block w-full rounded-xl border border-[#d7e6df] px-3 py-2 font-normal outline-none focus:border-[#078879]"
            placeholder="Search ride records"
          />
        </label>
        <label className="text-sm font-semibold text-[#315b55]">
          Ride status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="mt-1 block w-full rounded-xl border border-[#d7e6df] px-3 py-2 font-normal outline-none focus:border-[#078879]"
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
          rides.map((ride) => (
            <article
              key={ride.id}
              className="rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="break-all font-bold text-[#183b38]">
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
                <p className="font-extrabold text-[#078879]">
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
                  </dd>
                </div>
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
            </article>
          ))
        )}
      </section>
      {!loading && rides.length === 100 && (
        <p className="mt-4 text-xs text-gray-500">
          Showing the latest 100 matching rides.
        </p>
      )}
    </div>
  );
}
