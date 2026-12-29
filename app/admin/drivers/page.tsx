"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  DRIVER_DOCUMENT_LABELS,
  REQUIRED_DRIVER_DOCUMENT_TYPES,
  type DriverDocumentType,
} from "@/lib/driver-verification";
import { PageHeading, PaginationControls } from "@/components/portal-ui";
import { DocumentPreviewDialog } from "@/components/DocumentPreviewDialog";
import { readApiResponse } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";

type Vehicle = {
  id: string;
  vehicle_type: string | null;
  make: string | null;
  model: string | null;
  color: string | null;
  registration_number: string | null;
  is_verified: boolean;
};

type VerificationDocument = {
  id: string;
  document_type: DriverDocumentType;
  content_type: string;
  size_bytes: number;
  created_at: string;
};

type Application = {
  id: string;
  vehicle_id: string;
  status: "pending" | "approved" | "rejected";
  submitted_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  rejection_reason: string | null;
  documents: VerificationDocument[];
};

type Driver = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  gender: string | null;
  gender_verified: boolean;
  is_active: boolean;
  vehicles: Vehicle[];
  applications: Application[];
};

type ReviewNotification = {
  id: string;
  type: string;
  title: string;
  message: string;
  created_at: string;
};

type StatusFilter = "all" | "pending" | "approved" | "rejected" | "unsubmitted";

export default function AdminDriversPage() {
  const supabase = useMemo(() => createClient(), []);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [reviewNotifications, setReviewNotifications] = useState<ReviewNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [busyApplicationId, setBusyApplicationId] = useState("");
  const [busyGenderDriverId, setBusyGenderDriverId] = useState("");
  const [preview, setPreview] = useState<{
    document: VerificationDocument;
    signedUrl: string;
  } | null>(null);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);
  const [downloadDocId, setDownloadDocId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const fetchDrivers = useCallback(async (): Promise<Driver[]> => {
    const response = await fetch("/api/admin/drivers", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error?.message ?? "Driver records could not be loaded.");
    }
    return result.data.drivers as Driver[];
  }, []);

  const loadReviewNotifications = useCallback(async () => {
    const response = await fetch("/api/notifications", { cache: "no-store" });
    const result = await readApiResponse<{ notifications: ReviewNotification[] }>(response);
    setReviewNotifications(
      result.notifications.filter((item) => item.type === "driver_application_submitted")
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    const notificationTimer = window.setTimeout(() => {
      void loadReviewNotifications()
      .catch(() => {
        if (!cancelled) setReviewNotifications([]);
      });
    }, 0);
    void fetchDrivers()
      .then((loadedDrivers) => {
        if (!cancelled) setDrivers(loadedDrivers);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Driver records could not be loaded."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(notificationTimer);
    };
  }, [fetchDrivers, refreshKey, loadReviewNotifications]);

  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    async function subscribeForAdminNotifications() {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (cancelled || authError || !authData.user) return;
      const profileResponse = await fetch("/api/auth/me", { cache: "no-store" });
      if (!profileResponse.ok) return;
      const profileResult = await readApiResponse<{ profile: { role: string } }>(profileResponse);
      if (cancelled || profileResult.profile.role !== "admin") return;

      channel = supabase
        .channel(`admin-user-notifications-${authData.user.id}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "user_notifications",
            filter: `user_id=eq.${authData.user.id}`,
          },
          () => void loadReviewNotifications()
        )
        .subscribe();
    }
    void subscribeForAdminNotifications().catch(() => {});
    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [supabase, loadReviewNotifications]);

  async function openDocument(document: VerificationDocument) {
    setError("");
    setOpeningDocId(document.id);
    try {
      const params = new URLSearchParams({ documentId: document.id });
      const response = await fetch(`/api/admin/drivers/document-url?${params}`, {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error?.message ?? "Document access was denied.");
      }
      setPreview({ document, signedUrl: result.data.signedUrl as string });
    } catch (openError) {
      setError(
        openError instanceof Error ? openError.message : "Document access was denied."
      );
    } finally {
      setOpeningDocId(null);
    }
  }

  async function downloadDocument(document: VerificationDocument) {
    setDownloadDocId(document.id);
    setError("");
    try {
      const params = new URLSearchParams({ documentId: document.id, download: "1" });
      const response = await fetch(`/api/admin/drivers/document-url?${params}`, {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error?.message ?? "Document access was denied.");
      }
      window.location.assign(result.data.signedUrl as string);
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : "Document download could not be prepared."
      );
    } finally {
      setDownloadDocId(null);
    }
  }

  async function decide(application: Application, decision: "approved" | "rejected") {
    const rejectionReason = rejectionReasons[application.id]?.trim() ?? "";
    if (decision === "rejected" && !rejectionReason) {
      setError("Enter a rejection reason before rejecting this application.");
      return;
    }

    setBusyApplicationId(application.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/drivers/decision", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          applicationId: application.id,
          decision,
          rejectionReason,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(
          result.error?.message ?? "The verification decision could not be saved."
        );
      }
      setMessage(`Application ${decision}.`);
      setLoading(true);
      setRefreshKey((key) => key + 1);
    } catch (decisionError) {
      setError(
        decisionError instanceof Error
          ? decisionError.message
          : "The verification decision could not be saved."
      );
    } finally {
      setBusyApplicationId("");
    }
  }

  async function toggleGenderVerification(driver: Driver) {
    const nextVerified = !driver.gender_verified;
    if (nextVerified && !driver.gender?.trim()) {
      setError("Driver must set their gender before it can be verified.");
      return;
    }

    setBusyGenderDriverId(driver.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/drivers/gender-verification", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          driverId: driver.id,
          genderVerified: nextVerified,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(
          result.error?.message ?? "Gender verification could not be updated."
        );
      }
      setMessage(
        nextVerified
          ? `Gender verified for ${driver.full_name || "driver"}.`
          : `Gender verification revoked for ${driver.full_name || "driver"}.`
      );
      setRefreshKey((key) => key + 1);
    } catch (genderError) {
      setError(
        genderError instanceof Error
          ? genderError.message
          : "Gender verification could not be updated."
      );
    } finally {
      setBusyGenderDriverId("");
    }
  }

  const filteredDrivers = drivers.filter((driver) => {
    const query = search.trim().toLocaleLowerCase();
    const matchesSearch =
      !query ||
      [driver.full_name, driver.email, driver.phone]
        .some((value) => value?.toLocaleLowerCase().includes(query));
    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "unsubmitted"
        ? driver.applications.length === 0
        : driver.applications.some((application) => application.status === statusFilter));
    return matchesSearch && matchesStatus;
  });
  const visibleDrivers = filteredDrivers.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeading
        eyebrow="Trust and eligibility"
        title="Driver verification"
        description="Review private documents, verify driver gender, and record an auditable decision."
      />

      {reviewNotifications.length > 0 && (
        <section
          aria-label="Driver application notifications"
          className="mb-5 rounded-2xl border border-[#B7E9DC] bg-[#f0faf5] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#010202]">
                {reviewNotifications.length} application notification{reviewNotifications.length === 1 ? "" : "s"}
              </h2>
              <p className="mt-1 text-xs text-[#52645F]">
                Recent TrustGO inbox alerts include applications ready for review.
              </p>
            </div>
            <Link
              href="/admin/drivers"
              className="rounded-lg bg-[#1B554B] px-3 py-2 text-xs font-bold text-white hover:bg-[#123F37]"
            >
              Review applications
            </Link>
          </div>
          <ul className="mt-3 space-y-2">
            {reviewNotifications.slice(0, 3).map((notification) => (
              <li key={notification.id} className="rounded-xl bg-white/80 p-3 text-xs">
                <p className="font-semibold text-[#010202]">{notification.title}</p>
                <p className="mt-0.5 text-[#52645F]">{notification.message}</p>
                <time className="mt-1 block text-[10px] text-[#687A75]">
                  {new Date(notification.created_at).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        Documents are stored privately and opened through short-lived links. A live
        selfie is not proof of liveness. Approving an application also verifies its
        associated vehicle; all required document types are checked server-side.
      </section>

      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-4 rounded-lg bg-green-50 p-4 text-sm text-green-800">
          {message}
        </p>
      )}

      <section aria-label="Filter driver applications" className="mb-5 flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="driver-search">Search drivers</label>
        <input
          id="driver-search"
          type="search"
          value={search}
          onChange={(event) => {
            setPage(1);
            setSearch(event.target.value);
          }}
          maxLength={100}
          placeholder="Search name, email or phone"
          className="min-w-0 flex-1 rounded-xl border border-[#D7E3E5] bg-white px-3 py-2 text-sm sm:min-w-64"
        />
        {(
          [
            ["all", "All drivers"],
            ["pending", "Pending review"],
            ["approved", "Approved"],
            ["rejected", "Rejected"],
            ["unsubmitted", "Not submitted"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
          onClick={() => {
            setPage(1);
            setStatusFilter(value);
          }}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              statusFilter === value
                ? "bg-[#0D7A66] text-white"
                : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
            }`}
          >
            {label}
          </button>
        ))}
      </section>

      <section aria-label="Driver verification applications" className="space-y-5">
        {loading ? (
          <p className="rounded-xl border border-gray-100 bg-white p-6 text-gray-500">
            Loading applications…
          </p>
        ) : filteredDrivers.length === 0 ? (
          <p className="rounded-xl border border-gray-100 bg-white p-6 text-gray-500">
            No matching driver accounts found.
          </p>
        ) : (
          visibleDrivers.map((driver) => (
            <article
              key={driver.id}
              className="tg-card p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-gray-900">
                    {driver.full_name || "Name unavailable"}
                  </h2>
                  <p className="mt-1 text-xs text-gray-600">
                    {driver.email || "No email"} · {driver.phone || "No phone"}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-full bg-gray-100 px-2.5 py-1 capitalize text-gray-700">
                      Gender: {driver.gender || "Not set"}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-1 font-medium ${
                        driver.gender_verified
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {driver.gender_verified ? "Gender verified" : "Gender unverified"}
                    </span>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <span className="text-sm text-gray-600">
                    Account {driver.is_active ? "active" : "inactive"}
                  </span>
                  <button
                    type="button"
                    disabled={
                      busyGenderDriverId === driver.id ||
                      (!driver.gender_verified && !driver.gender?.trim())
                    }
                    onClick={() => void toggleGenderVerification(driver)}
                    className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {busyGenderDriverId === driver.id
                      ? "Saving…"
                      : driver.gender_verified
                        ? "Revoke gender verification"
                        : "Verify driver gender"}
                  </button>
                </div>
              </div>
              {driver.applications.length === 0 ? (
                <p className="mt-3 text-sm text-gray-500">
                  No verification application submitted.
                </p>
              ) : (
                <div className="mt-4 space-y-4">
                  {driver.applications.map((application) => {
                    const vehicle = driver.vehicles.find(
                      (item) => item.id === application.vehicle_id
                    );
                    const documentTypes = new Set(
                      application.documents.map((document) => document.document_type)
                    );
                    const missingDocuments = REQUIRED_DRIVER_DOCUMENT_TYPES.filter(
                      (documentType) => !documentTypes.has(documentType)
                    );

                    return (
                      <section
                        key={application.id}
                        className="rounded-xl border border-gray-200 bg-gray-50 p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h3 className="font-semibold capitalize text-gray-900">
                              {application.status} application
                            </h3>
                            <p className="mt-1 text-xs text-gray-500">
                              Submitted {new Date(application.submitted_at).toLocaleString()}
                            </p>
                            {vehicle && (
                              <p className="mt-2 text-sm text-gray-700">
                                {[
                                  vehicle.make,
                                  vehicle.model,
                                  vehicle.vehicle_type,
                                  vehicle.registration_number,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                                {vehicle.color ? ` · ${vehicle.color}` : ""}
                              </p>
                            )}
                          </div>
                          {application.status === "pending" && (
                            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800">
                              Pending review
                            </span>
                          )}
                        </div>

                        {application.documents.length === 0 ? (
                          <p className="mt-4 text-sm text-gray-500">
                            No documents uploaded.
                          </p>
                        ) : (
                          <ul className="mt-4 space-y-2">
                            {application.documents.map((document) => (
                              <li
                                key={document.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3 text-sm"
                              >
                                <span className="font-medium text-gray-800">
                                  {DRIVER_DOCUMENT_LABELS[document.document_type]}
                                  <span className="ml-2 text-xs font-normal text-gray-500">
                                    {document.content_type} ·{" "}
                                    {Math.ceil(document.size_bytes / 1024)} KB
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  disabled={openingDocId === document.id}
                                  onClick={() => void openDocument(document)}
                                  className="rounded-lg border border-[#0D7A66] px-3 py-1.5 text-xs font-semibold text-[#0D7A66] hover:bg-emerald-50 disabled:opacity-50"
                                >
                                  {openingDocId === document.id
                                    ? "Opening preview…"
                                    : "Preview securely"}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}

                        {application.status === "pending" && (
                          <div className="mt-4 border-t border-gray-200 pt-4">
                            <p className="text-xs text-gray-600">
                              {missingDocuments.length === 0
                                ? "Required document types are present."
                                : `Missing: ${missingDocuments
                                    .map((type) => DRIVER_DOCUMENT_LABELS[type])
                                    .join(", ")}`}
                            </p>
                            <label className="mt-3 block text-sm font-medium text-gray-700">
                              Rejection reason (required to reject)
                              <textarea
                                value={rejectionReasons[application.id] ?? ""}
                                onChange={(event) =>
                                  setRejectionReasons((current) => ({
                                    ...current,
                                    [application.id]: event.target.value,
                                  }))
                                }
                                maxLength={1000}
                                rows={2}
                                className="mt-1 block w-full rounded-lg border border-gray-300 p-2"
                              />
                            </label>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={
                                  Boolean(busyApplicationId) ||
                                  missingDocuments.length > 0
                                }
                                onClick={() => void decide(application, "approved")}
                                className="rounded-lg bg-[#0D7A66] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                              >
                                {busyApplicationId === application.id
                                  ? "Saving…"
                                  : "Approve"}
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busyApplicationId)}
                                onClick={() => void decide(application, "rejected")}
                                className="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        )}

                        {application.status === "rejected" &&
                          application.rejection_reason && (
                            <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">
                              Rejection reason: {application.rejection_reason}
                            </p>
                          )}
                        {application.status !== "pending" && application.reviewed_at && (
                          <p className="mt-3 text-xs text-gray-500">
                            Reviewed {new Date(application.reviewed_at).toLocaleString()}
                          </p>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </article>
          ))
        )}
      </section>
      <PaginationControls
        page={page}
        pageSize={pageSize}
        total={filteredDrivers.length}
        onPageChange={setPage}
      />
      {preview && (
        <DocumentPreviewDialog
          title={DRIVER_DOCUMENT_LABELS[preview.document.document_type]}
          contentType={preview.document.content_type}
          signedUrl={preview.signedUrl}
          onClose={() => setPreview(null)}
          downloading={downloadDocId === preview.document.id}
          onDownload={() => void downloadDocument(preview.document)}
        />
      )}
    </div>
  );
}
