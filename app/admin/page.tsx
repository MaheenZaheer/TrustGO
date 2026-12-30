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
  const rideStates = overview
    ? [
        { label: "Active", value: overview.activeRides, color: "#74AEED" },
        { label: "Completed", value: overview.completedRides, color: "#24B491" },
        { label: "Cancelled", value: overview.cancelledRides, color: "#94A3A0" },
        {
          label: "Other / pending",
          value: Math.max(
            0,
            overview.totalRides -
              overview.activeRides -
              overview.completedRides -
              overview.cancelledRides
          ),
          color: "#1B554B",
        },
      ]
    : [];
  const applicationStates = overview
    ? [
        { label: "Approved", value: overview.approvedDrivers, color: "#24B491" },
        { label: "Pending", value: overview.pendingDriverApplications, color: "#74AEED" },
        { label: "Rejected", value: overview.rejectedDriverApplications, color: "#94A3A0" },
      ]
    : [];
  const applicationTotal = applicationStates.reduce((sum, item) => sum + item.value, 0);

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

      <section className="mb-6 grid gap-4 overflow-hidden rounded-[1.5rem] bg-[#0B1220] p-6 text-white shadow-xl shadow-slate-900/15 sm:p-7 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-400">Operations at a glance</p>
          <h2 className="mt-2 max-w-xl text-2xl font-extrabold tracking-tight sm:text-3xl">Keep the TrustGO network moving safely.</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">Platform counts, driver reviews, and SOS safety queues drawn live from Supabase.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <div className="min-w-32 rounded-2xl border border-white/10 bg-white/5 px-4 py-3.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Active rides</p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-white">{loading ? "—" : overview?.activeRides ?? 0}</p>
          </div>
          <div className={`min-w-32 rounded-2xl border px-4 py-3.5 ${(overview?.activeSosIncidents ?? 0) > 0 ? "border-rose-400/40 bg-rose-500/20" : "border-white/10 bg-white/5"}`}>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-300">Open SOS</p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-white">{loading ? "—" : overview?.activeSosIncidents ?? 0}</p>
          </div>
        </div>
      </section>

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
                className="h-32 animate-pulse rounded-[1.15rem] border border-[#E2EAEC] bg-white"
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

      {!loading && overview && (
        <section aria-label="Platform activity charts" className="mt-5 grid gap-4 lg:grid-cols-2">
          <article className="tg-card p-5 sm:p-6">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#1B554B]">Ride lifecycle</p>
                <h2 className="mt-1 text-lg font-bold">Recorded ride outcomes</h2>
              </div>
              <span className="rounded-full bg-[#E7F7F2] px-3 py-1 text-xs font-bold text-[#1B554B]">{overview.totalRides} total</span>
            </div>
            <div className="space-y-4">
              {rideStates.map((item) => {
                const share = overview.totalRides > 0 ? Math.min(100, (item.value / overview.totalRides) * 100) : 0;
                return (
                  <div key={item.label}>
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                      <span className="font-medium text-[#52645F]">{item.label}</span>
                      <span className="font-bold tabular-nums">{item.value}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[#E2EAEC]" role="img" aria-label={`${item.label}: ${item.value} rides`}>
                      <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${share}%`, backgroundColor: item.color }} />
                    </div>
                  </div>
                );
              })}
            </div>
            {overview.totalRides === 0 && <p className="mt-4 text-xs text-[#687A75]">No rides have been recorded yet.</p>}
          </article>

          <article className="tg-card p-5 sm:p-6">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#1B554B]">Driver verification</p>
                <h2 className="mt-1 text-lg font-bold">Application decisions</h2>
              </div>
              <span className="rounded-full bg-[#F1F8F7] px-3 py-1 text-xs font-bold text-[#1B554B]">{applicationTotal} counted</span>
            </div>
            <div className="space-y-4">
              {applicationStates.map((item) => {
                const share = applicationTotal > 0 ? Math.min(100, (item.value / applicationTotal) * 100) : 0;
                return (
                  <div key={item.label}>
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                      <span className="font-medium text-[#52645F]">{item.label}</span>
                      <span className="font-bold tabular-nums">{item.value}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[#E2EAEC]" role="img" aria-label={`${item.label}: ${item.value} driver applications`}>
                      <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${share}%`, backgroundColor: item.color }} />
                    </div>
                  </div>
                );
              })}
            </div>
            {applicationTotal === 0 && <p className="mt-4 text-xs text-[#687A75]">No driver applications have been recorded yet.</p>}
          </article>
        </section>
      )}

      {!loading && !error && !metrics.length && (
        <p className="mt-6 text-sm text-gray-500">No platform statistics are available.</p>
      )}

    </div>
  );
}
