"use client";

import { useEffect, useState } from "react";
import { unstable_rethrow } from "next/navigation";

type Overview = {
  passengers: number;
  drivers: number;
  totalRides: number;
  activeRides: number;
  completedRides: number;
  cancelledRides: number;
  approvedDrivers: number;
  pendingDriverApplications: number;
  rejectedDriverApplications: number;
};

export default function AdminDashboard() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadOverview() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/admin/overview", {
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error?.message ?? "Dashboard data could not be loaded.");
        }
        if (!cancelled) setOverview(result.data as Overview);
      } catch (loadError) {
        
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Dashboard data could not be loaded."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadOverview();
    return () => {
      cancelled = true;
    };
  }, []);

  const metrics = overview
    ? [
        ["Total passengers", overview.passengers],
        ["Total drivers", overview.drivers],
        ["Total rides", overview.totalRides],
        ["Active rides", overview.activeRides],
        ["Completed rides", overview.completedRides],
        ["Cancelled rides", overview.cancelledRides],
        ["Approved drivers", overview.approvedDrivers],
        ["Pending applications", overview.pendingDriverApplications],
        ["Rejected applications", overview.rejectedDriverApplications],
      ]
    : [];

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900">Dashboard overview</h1>
        <p className="mt-1 text-gray-500">
          Current platform activity from TrustGO records.
        </p>
      </header>

      {error && (
        <p role="alert" className="mb-6 rounded-lg bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}

      <section aria-label="Platform statistics" className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {loading
          ? Array.from({ length: 9 }, (_, index) => (
              <div
                key={index}
                className="h-28 animate-pulse rounded-2xl border border-gray-100 bg-white"
              />
            ))
          : metrics.map(([label, value]) => (
              <article
                key={label}
                className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm"
              >
                <h2 className="text-sm font-medium text-gray-500">{label}</h2>
                <p className="mt-3 text-3xl font-bold text-gray-900">{value}</p>
              </article>
            ))}
      </section>

      {!loading && !error && !metrics.length && (
        <p className="mt-6 text-sm text-gray-500">No platform statistics are available.</p>
      )}

    </div>
  );
}
