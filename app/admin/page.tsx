"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MetricCard, PageHeading } from "@/components/portal-ui";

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
  openFraudReports?: number;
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
        ["Open fraud reports", overview.openFraudReports ?? 0],
        ["Unacknowledged alerts", overview.unacknowledgedAlerts ?? 0],
      ]
    : [];

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeading
        eyebrow="TrustGO operations"
        title="Dashboard overview"
        description="A live view of platform activity, driver verification, and safety operations."
        action={
          <>
          <Link
            href="/admin/safety"
            className="tg-button-secondary border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
          >
            Safety & Fraud ({(overview?.activeSosIncidents ?? 0) + (overview?.openFraudReports ?? 0)})
          </Link>
          <Link
            href="/admin/drivers"
            className="tg-button-primary px-4 py-2 text-xs"
          >
            Review Drivers ({overview?.pendingDriverApplications ?? 0})
          </Link>
          </>
        }
      />

      {error && (
        <p role="alert" className="mb-6 rounded-lg bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}

      <section aria-label="Platform statistics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {loading
          ? Array.from({ length: 6 }, (_, index) => (
              <div
                key={index}
                aria-hidden="true"
                className="h-32 animate-pulse rounded-[1.15rem] border border-[#dce9e4] bg-white"
              />
            ))
          : metrics.map(([label, value]) => (
              <MetricCard
                key={String(label)}
                label={String(label)}
                value={value}
                tone={
                  (String(label).includes("SOS") ||
                    String(label).includes("fraud") ||
                    String(label).includes("Unacknowledged")) &&
                  Number(value) > 0
                    ? "danger"
                    : String(label).includes("Pending") && Number(value) > 0
                      ? "warning"
                      : "default"
                }
              />
            ))}
      </section>

      {!loading && !error && !metrics.length && (
        <p className="mt-6 text-sm text-gray-500">No platform statistics are available.</p>
      )}

    </div>
  );
}
