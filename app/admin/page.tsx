"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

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
  activeSosIncidents?: number;
  unacknowledgedAlerts?: number;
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
        ["Active SOS incidents", overview.activeSosIncidents ?? 0],
        ["Unacknowledged alerts", overview.unacknowledgedAlerts ?? 0],
      ]
    : [];

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-[#183b38]">Dashboard overview</h1>
          <p className="mt-1 text-sm text-[#607a75]">
            Current platform activity, driver verification, and safety monitoring.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/admin/safety"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
          >
            Safety & SOS ({overview?.activeSosIncidents ?? 0})
          </Link>
          <Link
            href="/admin/drivers"
            className="rounded-xl bg-[#078879] px-4 py-2 text-xs font-bold text-white hover:bg-[#066e62]"
          >
            Review Drivers ({overview?.pendingDriverApplications ?? 0})
          </Link>
        </div>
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
                className="h-28 animate-pulse rounded-2xl border border-[#dcece5] bg-white"
              />
            ))
          : metrics.map(([label, value]) => {
              const isSosHighlight =
                label === "Active SOS incidents" && Number(value) > 0;
              return (
                <article
                  key={label}
                  className={`rounded-2xl border bg-white p-6 shadow-sm ${
                    isSosHighlight ? "border-red-300 bg-red-50/40" : "border-[#dcece5]"
                  }`}
                >
                  <h2 className="text-sm font-semibold text-[#607a75]">{label}</h2>
                  <p
                    className={`mt-3 text-3xl font-extrabold ${
                      isSosHighlight ? "text-red-700" : "text-[#183b38]"
                    }`}
                  >
                    {value}
                  </p>
                </article>
              );
            })}
      </section>

      {!loading && !error && !metrics.length && (
        <p className="mt-6 text-sm text-gray-500">No platform statistics are available.</p>
      )}

    </div>
  );
}
