"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { readApiResponse } from "@/lib/api/client";
import { getStatusBadgeClasses, getStatusLabel } from "@/lib/rides";

type SharedJourney = {
  ride_id: string;
  status: string;
  ride_category: string;
  pickup_address: string;
  destination_address: string;
  driver_first_name: string | null;
  vehicle_summary: string | null;
  latest_latitude: number | null;
  latest_longitude: number | null;
  latest_location_at: string | null;
  active_sos: boolean;
};

function SharedJourneyContent() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";
  const [journey, setJourney] = useState<SharedJourney | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadJourney = useCallback(async () => {
    if (!token) {
      setJourney(null);
      setError("This shared journey was not found or has expired.");
      setLoading(false);
      return;
    }
    try {
      const response = await fetch(`/api/share/${encodeURIComponent(token)}`, {
        cache: "no-store",
      });
      const data = await readApiResponse<{ journey: SharedJourney }>(response);
      setJourney(data.journey);
      setError("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Shared journey could not be loaded."
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void loadJourney();
    }, 0);
    const timer = window.setInterval(() => {
      void loadJourney();
    }, 10000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [loadJourney]);

  return (
    <main className="min-h-screen bg-[#F7FAF9] px-4 py-10 text-[#010202]">
      <div className="mx-auto max-w-2xl space-y-5">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-2xl font-extrabold tracking-tight">
            Trust<span className="text-[#1B554B]">GO</span>
          </Link>
          <span className="rounded-full bg-[#E7F7F2] px-3 py-1 text-xs font-bold text-[#1B554B]">
            Live Shared Journey
          </span>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-[#E2EAEC] bg-white p-6 text-sm text-[#52645F]">
            Loading live journey status...
          </div>
        ) : error || !journey ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
            {error || "This shared journey is unavailable."}
          </div>
        ) : (
          <section className="space-y-4 rounded-2xl border border-[#E2EAEC] bg-white p-6 shadow-sm">
            {journey.active_sos && (
              <div className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm font-bold text-red-700">
                SOS Alert Active on this journey. TrustGO safety administrators have been notified.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-xl font-extrabold">{journey.ride_category}</h1>
                <p className="font-mono text-xs text-[#687A75]">
                  Ride {journey.ride_id}
                </p>
              </div>
              <span
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${getStatusBadgeClasses(
                  journey.status
                )}`}
              >
                {getStatusLabel(journey.status)}
              </span>
            </div>

            <div className="space-y-2 rounded-xl bg-[#F7FAF9] p-4 text-sm">
              <p>
                <span className="font-semibold text-[#1B554B]">Pickup:</span>{" "}
                {journey.pickup_address}
              </p>
              <p>
                <span className="font-semibold text-rose-600">Destination:</span>{" "}
                {journey.destination_address}
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-[#F7FAF9] p-4 text-xs">
                <p className="font-bold uppercase tracking-wider text-[#1B554B]">
                  Driver & Vehicle
                </p>
                <p className="mt-1 font-semibold text-[#010202]">
                  {journey.driver_first_name || "Pending assignment"}
                </p>
                <p className="mt-0.5 text-[#52645F]">
                  {journey.vehicle_summary || "—"}
                </p>
              </div>

              <div className="rounded-xl bg-[#F7FAF9] p-4 text-xs">
                <p className="font-bold uppercase tracking-wider text-[#1B554B]">
                  Latest Location
                </p>
                {journey.latest_latitude != null &&
                journey.latest_longitude != null ? (
                  <>
                    <p className="mt-1 font-mono font-semibold text-[#010202]">
                      {journey.latest_latitude.toFixed(5)},{" "}
                      {journey.latest_longitude.toFixed(5)}
                    </p>
                    {journey.latest_location_at && (
                      <p className="mt-0.5 text-[#52645F]">
                        Updated{" "}
                        {new Date(journey.latest_location_at).toLocaleTimeString()}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-1 text-[#52645F]">Waiting for GPS update</p>
                )}
              </div>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

export default function SharedJourneyPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#F7FAF9] px-4 py-10 text-[#010202]">
          <div className="mx-auto max-w-2xl rounded-2xl border border-[#d6e9e4] bg-white p-8 text-center text-sm text-[#52645F] shadow-sm">
            Loading live shared journey...
          </div>
        </main>
      }
    >
      <SharedJourneyContent />
    </Suspense>
  );
}
