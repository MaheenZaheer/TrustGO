"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeading, PaginationControls } from "@/components/portal-ui";
import { readApiResponse } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";

type SosIncident = {
  id: string;
  ride_id: string | null;
  triggered_by: string;
  trigger_role: string;
  triggeredByName: string;
  triggeredByPhone: string;
  latitude: number | null;
  longitude: number | null;
  notes: string;
  status: "active" | "acknowledged" | "resolved";
  resolution_notes: string | null;
  created_at: string;
};

type SafetyAlert = {
  id: string;
  ride_id: string;
  alert_type: string;
  severity: string;
  details: string;
  acknowledged: boolean;
  acknowledged_at: string | null;
  created_at: string;
};

type FraudReport = {
  ride_id: string;
  mismatch_reported_by: string | null;
  mismatch_reported_role: "passenger" | "driver" | null;
  mismatch_target_user_id: string | null;
  mismatch_reason: string | null;
  mismatch_reported_at: string | null;
  admin_resolved_at: string | null;
  reporterName: string;
  targetName: string;
  targetEmail: string;
  targetPhone: string;
  targetRole: string;
  targetIsActive: boolean | null;
  passengerPhotoUrl: string | null;
  driverPhotoUrl: string | null;
};

const ALERT_TYPE_LABELS: Record<string, string> = {
  sos: "Ride SOS",
  ride_pin_failed: "Ride PIN failed",
  route_deviation: "Route deviation",
  unusual_stop: "Unusual stop",
  identity_fraud_report: "Identity fraud report",
};

function alertTypeLabel(alertType: string) {
  return ALERT_TYPE_LABELS[alertType] ?? alertType.replaceAll("_", " ");
}

const ALERTS_PAGE_SIZE = 10;

export default function AdminSafetyPage() {
  const supabase = useMemo(() => createClient(), []);
  const [incidents, setIncidents] = useState<SosIncident[]>([]);
  const [alerts, setAlerts] = useState<SafetyAlert[]>([]);
  const [fraudReports, setFraudReports] = useState<FraudReport[]>([]);
  const [fraudNotes, setFraudNotes] = useState<Record<string, string>>({});
  const [statusFilter, setStatusFilter] = useState("all");
  const [alertFilter, setAlertFilter] = useState<"all" | "open" | "acknowledged">("all");
  const [alertsPage, setAlertsPage] = useState(1);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadSafety = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ status: statusFilter });
      const response = await fetch(`/api/admin/safety?${params}`, {
        cache: "no-store",
      });
      const data = await readApiResponse<{
        incidents: SosIncident[];
        alerts: SafetyAlert[];
        fraudReports?: FraudReport[];
      }>(response);
      setIncidents(data.incidents);
      setAlerts(data.alerts);
      setFraudReports(data.fraudReports ?? []);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Safety records could not be loaded."
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSafety();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSafety]);

  useEffect(() => {
    const channel = supabase
      .channel("admin-safety-live")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "sos_incidents" },
        () => {
          void loadSafety();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "safety_alerts" },
        () => {
          void loadSafety();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "ride_photo_verifications" },
        () => {
          void loadSafety();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, loadSafety]);

  async function updateIncident(
    incidentId: string,
    status: "acknowledged" | "resolved"
  ) {
    setBusyId(incidentId);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/safety", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          incidentId,
          status,
          resolutionNotes: resolutionNotes[incidentId] ?? "",
        }),
      });
      await readApiResponse<{ incident: unknown }>(response);
      setMessage(`SOS incident marked ${status}.`);
      await loadSafety();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update incident.");
    } finally {
      setBusyId("");
    }
  }

  async function acknowledgeAlert(alertId: string) {
    setBusyId(alertId);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/safety", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "alert", alertId }),
      });
      await readApiResponse<{ alert: unknown }>(response);
      setMessage("Safety alert acknowledged.");
      await loadSafety();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not acknowledge alert.");
    } finally {
      setBusyId("");
    }
  }

  async function deleteReportedUser(report: FraudReport) {
    if (!report.mismatch_target_user_id) return;
    const confirmed = window.confirm(
      `Delete the ${report.targetRole} account (${report.targetName})? This removes the app data and the login account.`
    );
    if (!confirmed) return;
    setBusyId(`delete-${report.ride_id}`);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/users/delete", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId: report.mismatch_target_user_id,
        }),
      });
      await readApiResponse<{ deleted: unknown }>(response);
      setMessage(
        `${report.targetRole} account (${report.targetName}) and its app data deleted.`
      );
      await loadSafety();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete account."
      );
    } finally {
      setBusyId("");
    }
  }

  async function resolveFraudReport(rideId: string) {
    setBusyId(`resolve-fraud-${rideId}`);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/safety/fraud-resolution", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rideId,
          resolutionNotes: fraudNotes[rideId] ?? "",
        }),
      });
      await readApiResponse<{ report: unknown }>(response);
      setMessage("Identity fraud report marked resolved.");
      await loadSafety();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not resolve fraud report."
      );
    } finally {
      setBusyId("");
    }
  }

  const filteredAlerts = useMemo(() => {
    if (alertFilter === "open") {
      return alerts.filter((alert) => !alert.acknowledged);
    }
    if (alertFilter === "acknowledged") {
      return alerts.filter((alert) => alert.acknowledged);
    }
    return alerts;
  }, [alerts, alertFilter]);

  const visibleAlerts = filteredAlerts.slice(
    (alertsPage - 1) * ALERTS_PAGE_SIZE,
    alertsPage * ALERTS_PAGE_SIZE
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeading
        eyebrow="Journey safety"
        title="Safety & SOS Incidents"
        description="Monitor active SOS emergencies, route deviations, and unexpected stops."
        action={
          <label className="text-xs font-semibold text-[#1B554B]">
            <span className="sr-only">Filter SOS status</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-[#D7E3E5] bg-white px-3 py-2 text-sm font-medium text-[#010202]"
            >
              <option value="all">All SOS statuses</option>
              <option value="active">Active</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
        }
      />

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded-xl bg-[#E7F7F2] p-4 text-sm text-[#123F37]">
          {message}
        </p>
      )}

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-bold text-[#183b38]">
            Identity Fraud Reports — Live Photo Disapprovals ({fraudReports.length})
          </h2>
          <p className="text-xs text-[#607a75]">
            Triggered when a passenger or driver disapproves the other person&apos;s live verification photo. Review the private photos and deactivate fraudulent accounts.
          </p>
        </div>

        {loading ? (
          <p className="tg-card p-6 text-sm text-[#607a75]">
            Loading fraud reports...
          </p>
        ) : fraudReports.length === 0 ? (
          <p className="tg-card p-6 text-sm text-[#607a75]">
            No live photo fraud reports recorded.
          </p>
        ) : (
          fraudReports.map((report) => (
            <article
              key={report.ride_id}
              className={`rounded-2xl border bg-white p-5 shadow-sm ${
                report.admin_resolved_at ? "border-[#dcece5]" : "border-red-300"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${
                      report.admin_resolved_at
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-red-100 text-red-700"
                    }`}
                  >
                    {report.admin_resolved_at ? "Resolved" : "Open Fraud Report"}
                  </span>
                  <h3 className="mt-2 font-bold text-[#183b38]">
                    Reported {report.targetRole}: {report.targetName}
                    {report.targetIsActive === false && (
                      <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">
                        Account Deactivated
                      </span>
                    )}
                  </h3>
                  <p className="mt-0.5 text-xs text-[#52716c]">
                    {report.targetEmail || "No email"}
                    {report.targetPhone ? ` · ${report.targetPhone}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-[#607a75]">
                    Reported by {report.reporterName} ({report.mismatch_reported_role ?? "participant"}) ·{" "}
                    <span className="font-mono">Ride {report.ride_id}</span>
                    {report.mismatch_reported_at
                      ? ` · ${new Date(report.mismatch_reported_at).toLocaleString()}`
                      : ""}
                  </p>
                  {report.mismatch_reason && (
                    <p className="mt-2 rounded-lg bg-red-50 p-2.5 text-xs text-red-800">
                      {report.mismatch_reason}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-2 sm:items-end">
                  {!report.admin_resolved_at && (
                    <input
                      value={fraudNotes[report.ride_id] ?? ""}
                      onChange={(e) =>
                        setFraudNotes((prev) => ({
                          ...prev,
                          [report.ride_id]: e.target.value,
                        }))
                      }
                      placeholder="Resolution notes (optional)"
                      className="rounded-lg border border-[#d7e6df] px-3 py-1.5 text-xs"
                    />
                  )}
                  <div className="flex flex-wrap gap-2">
                    {report.mismatch_target_user_id && (
                      <button
                        type="button"
                        disabled={busyId === `delete-${report.ride_id}`}
                        onClick={() => void deleteReportedUser(report)}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {busyId === `delete-${report.ride_id}`
                          ? "Deleting..."
                          : `Delete ${report.targetRole} account`}
                      </button>
                    )}
                    {!report.admin_resolved_at && (
                      <button
                        type="button"
                        disabled={busyId === `resolve-fraud-${report.ride_id}`}
                        onClick={() => void resolveFraudReport(report.ride_id)}
                        className="rounded-lg bg-[#078879] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#066e62] disabled:opacity-50"
                      >
                        {busyId === `resolve-fraud-${report.ride_id}`
                          ? "Saving..."
                          : "Mark Resolved"}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {(report.passengerPhotoUrl || report.driverPhotoUrl) && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 rounded-xl bg-[#f7fbf9] p-3">
                    <p className="text-[11px] font-bold uppercase text-[#607a75]">
                      Passenger Live Photo
                    </p>
                    {report.passengerPhotoUrl ? (
                      <div className="relative h-44 w-full overflow-hidden rounded-lg border border-[#dcece5] bg-white">
                        <Image
                          src={report.passengerPhotoUrl}
                          alt="Passenger live photo for fraud review"
                          fill
                          unoptimized
                          referrerPolicy="no-referrer"
                          className="object-cover"
                        />
                      </div>
                    ) : (
                      <p className="text-xs text-[#607a75]">No passenger photo uploaded.</p>
                    )}
                  </div>
                  <div className="space-y-1.5 rounded-xl bg-[#f7fbf9] p-3">
                    <p className="text-[11px] font-bold uppercase text-[#607a75]">
                      Driver Live Photo
                    </p>
                    {report.driverPhotoUrl ? (
                      <div className="relative h-44 w-full overflow-hidden rounded-lg border border-[#dcece5] bg-white">
                        <Image
                          src={report.driverPhotoUrl}
                          alt="Driver live photo for fraud review"
                          fill
                          unoptimized
                          referrerPolicy="no-referrer"
                          className="object-cover"
                        />
                      </div>
                    ) : (
                      <p className="text-xs text-[#607a75]">No driver photo uploaded.</p>
                    )}
                  </div>
                </div>
              )}
            </article>
          ))
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-bold text-[#010202]">SOS Incidents</h2>
        {loading ? (
          <p className="rounded-2xl border border-[#E2EAEC] bg-white p-6 text-sm text-[#52645F]">
            Loading safety incidents...
          </p>
        ) : incidents.length === 0 ? (
          <p className="rounded-2xl border border-[#E2EAEC] bg-white p-6 text-sm text-[#52645F]">
            No SOS incidents found for this filter.
          </p>
        ) : (
          incidents.map((incident) => (
            <article
              key={incident.id}
              className={`rounded-2xl border bg-white p-5 shadow-sm ${
                incident.status === "active"
                  ? "border-red-300"
                  : "border-[#E2EAEC]"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${
                      incident.status === "active"
                        ? "bg-red-100 text-red-700"
                        : incident.status === "acknowledged"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {incident.status}
                  </span>
                  <h3 className="mt-2 font-bold text-[#010202]">
                    {incident.triggeredByName} ({incident.trigger_role})
                    {incident.triggeredByPhone ? ` · ${incident.triggeredByPhone}` : ""}
                  </h3>
                  <p className="mt-1 font-mono text-xs text-[#687A75]">
                    Ride: {incident.ride_id ?? "No linked ride"}
                  </p>
                  <p className="mt-1 text-xs text-[#52645F]">
                    Coordinates: {(() => {
                      const latitude = incident.latitude;
                      const longitude = incident.longitude;
                      return latitude === null || longitude === null
                        ? "Unavailable"
                        : `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
                    })()}{" "}
                    {new Date(incident.created_at).toLocaleString()}
                  </p>
                  {incident.notes && (
                    <p className="mt-2 rounded-lg bg-[#F7FAF9] p-2.5 text-sm text-[#010202]">
                      {incident.notes}
                    </p>
                  )}
                </div>

                {incident.status !== "resolved" && (
                  <div className="flex flex-col gap-2 sm:items-end">
                    <input
                      value={resolutionNotes[incident.id] ?? ""}
                      onChange={(e) =>
                        setResolutionNotes((prev) => ({
                          ...prev,
                          [incident.id]: e.target.value,
                        }))
                      }
                      placeholder="Resolution notes (optional)"
                      className="rounded-lg border border-[#D7E3E5] px-3 py-1.5 text-xs"
                    />
                    <div className="flex gap-2">
                      {incident.status === "active" && (
                        <button
                          type="button"
                          disabled={busyId === incident.id}
                          onClick={() =>
                            void updateIncident(incident.id, "acknowledged")
                          }
                          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 disabled:opacity-50"
                        >
                          Acknowledge
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === incident.id}
                        onClick={() => void updateIncident(incident.id, "resolved")}
                        className="rounded-lg bg-[#1B554B] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        Resolve
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </article>
          ))
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#010202]">
              Route Deviation & Stop Alerts ({filteredAlerts.length})
            </h2>
            <p className="text-xs text-[#52645F]">
              Automated monitoring alerts raised during ongoing journeys.
            </p>
          </div>
          <label className="text-xs font-semibold text-[#1B554B]">
            <span className="sr-only">Filter safety alerts</span>
            <select
              value={alertFilter}
              onChange={(event) => {
                setAlertsPage(1);
                setAlertFilter(event.target.value as "all" | "open" | "acknowledged");
              }}
              className="rounded-xl border border-[#D7E3E5] bg-white px-3 py-2 text-xs font-semibold text-[#010202]"
            >
              <option value="all">All alerts</option>
              <option value="open">Open only</option>
              <option value="acknowledged">Acknowledged</option>
            </select>
          </label>
        </div>
        {loading ? (
          <p className="tg-card p-6 text-sm text-[#52645F]">
            Loading route and stop alerts...
          </p>
        ) : filteredAlerts.length === 0 ? (
          <p className="tg-card p-6 text-sm text-[#52645F]">
            No route deviation or unexpected stop alerts found for this filter.
          </p>
        ) : (
          <div className="tg-card overflow-hidden">
            <div className="divide-y divide-[#eaf1ed]">
              {visibleAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm sm:px-5"
                >
                  <div className="min-w-0">
                    <span className="font-bold uppercase text-[#1B554B]">
                      {alertTypeLabel(alert.alert_type)}
                    </span>{" "}
                    <span className="font-mono text-xs text-[#687A75]">
                      · Ride {alert.ride_id} ·{" "}
                      {new Date(alert.created_at).toLocaleString()}
                    </span>
                    <p className="mt-1 text-xs text-[#52645F]">{alert.details}</p>
                  </div>
                  {alert.acknowledged ? (
                    <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                      Acknowledged
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === alert.id}
                      onClick={() => void acknowledgeAlert(alert.id)}
                      className="rounded-lg border border-[#1B554B] px-3 py-1.5 text-xs font-semibold text-[#1B554B] hover:bg-[#E7F7F2] disabled:opacity-50"
                    >
                      {busyId === alert.id ? "Saving..." : "Acknowledge"}
                    </button>
                  )}
                </div>
              ))}
            </div>
            <PaginationControls
              page={alertsPage}
              pageSize={ALERTS_PAGE_SIZE}
              total={filteredAlerts.length}
              onPageChange={setAlertsPage}
            />
          </div>
        )}
      </section>
    </div>
  );
}
