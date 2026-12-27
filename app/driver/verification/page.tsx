"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DocumentPreviewDialog } from "@/components/DocumentPreviewDialog";
import {
  DRIVER_DOCUMENT_LABELS,
  DRIVER_DOCUMENT_MAX_SIZE,
  DRIVER_DOCUMENT_TYPES,
  REQUIRED_DRIVER_DOCUMENT_TYPES,
  type DriverDocumentType,
} from "@/lib/driver-verification";
import { readApiResponse } from "@/lib/api/client";

type Vehicle = {
  id: string;
  vehicle_type: string | null;
  make: string | null;
  model: string | null;
  color: string | null;
  registration_number?: string | null;
  is_verified: boolean;
};

type VerificationDocument = {
  id: string;
  document_type: DriverDocumentType;
  content_type: string;
  size_bytes: number;
  created_at: string;
};

type VerificationApplication = {
  id: string;
  vehicle_id: string;
  status: "draft" | "pending" | "approved" | "rejected";
  submitted_at: string;
  reviewed_at: string | null;
  rejection_reason: string | null;
};

type VerificationData = {
  application: VerificationApplication | null;
  documents: VerificationDocument[];
  vehicles: Vehicle[];
};

type UploadItemState = {
  fileName: string;
  fileSize: number;
  progress: number;
  status: "uploading" | "success" | "error";
  errorMessage?: string;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function uploadDocumentWithProgress(
  formData: FormData,
  onProgress: (percent: number) => void
): Promise<{ document: VerificationDocument }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/driver/verification/documents");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as
          | { success: true; data: { document: VerificationDocument } }
          | { success: false; error?: { message?: string } };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.success) {
          onProgress(100);
          resolve(parsed.data);
          return;
        }
        reject(
          new Error(
            !parsed.success && parsed.error?.message
              ? parsed.error.message
              : "The document upload could not be confirmed."
          )
        );
      } catch {
        reject(new Error("The server returned an invalid upload response."));
      }
    };

    xhr.onerror = () => {
      reject(new Error("Network error while uploading the document."));
    };

    xhr.send(formData);
  });
}

const IMAGE_ONLY_TYPES = new Set<DriverDocumentType>([
  "vehicle_photo",
  "profile_photo",
  "live_selfie",
]);

export default function DriverVerificationPage() {
  const [data, setData] = useState<VerificationData | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploadingType, setUploadingType] = useState<DriverDocumentType | null>(null);
  const [dragOverType, setDragOverType] = useState<DriverDocumentType | null>(null);
  const [uploadStates, setUploadStates] = useState<
    Partial<Record<DriverDocumentType, UploadItemState>>
  >({});
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    document: VerificationDocument;
    signedUrl: string;
  } | null>(null);
  const [downloadDocId, setDownloadDocId] = useState<string | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const fetchVerification = useCallback(async () => {
    const response = await fetch("/api/driver/verification", {
      cache: "no-store",
    });
    return readApiResponse<VerificationData>(response);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchVerification()
      .then((verification) => {
        if (cancelled) return;
        setData(verification);
        setVehicleId(
          verification.application?.vehicle_id ??
            verification.vehicles[0]?.id ??
            ""
        );
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Your verification information could not be loaded."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchVerification]);

  async function refreshVerification() {
    const verification = await fetchVerification();
    setData(verification);
    setVehicleId(
      verification.application?.vehicle_id ?? verification.vehicles[0]?.id ?? ""
    );
  }

  async function uploadDocuments(
    documentType: DriverDocumentType,
    files: File[]
  ) {
    if (!vehicleId || files.length === 0) return;
    if (files.length > 1) {
      setError("Choose one file for this document slot. Replace it later if you need to correct it.");
      return;
    }
    setUploadingType(documentType);
    setError("");
    setMessage("");

    try {
      for (const file of files) {
        if (file.size > DRIVER_DOCUMENT_MAX_SIZE) {
          const errMsg = `${file.name} (${formatBytes(file.size)}) exceeds the 10 MB limit.`;
          setUploadStates((prev) => ({
            ...prev,
            [documentType]: {
              fileName: file.name,
              fileSize: file.size,
              progress: 0,
              status: "error",
              errorMessage: errMsg,
            },
          }));
          throw new Error(errMsg);
        }

        setUploadStates((prev) => ({
          ...prev,
          [documentType]: {
            fileName: file.name,
            fileSize: file.size,
            progress: 5,
            status: "uploading",
          },
        }));

        const formData = new FormData();
        formData.set("vehicleId", vehicleId);
        formData.set("documentType", documentType);
        formData.set("file", file);

        await uploadDocumentWithProgress(formData, (percent) => {
          setUploadStates((prev) => {
            const current = prev[documentType];
            if (!current) return prev;
            return {
              ...prev,
              [documentType]: { ...current, progress: percent },
            };
          });
        });

        setUploadStates((prev) => ({
          ...prev,
          [documentType]: {
            fileName: file.name,
            fileSize: file.size,
            progress: 100,
            status: "success",
          },
        }));
      }

      await refreshVerification();
      setMessage(
        `${DRIVER_DOCUMENT_LABELS[documentType]} saved securely to your draft. It will not be sent to administrators until you submit it.`
      );
    } catch (uploadError) {
      const msg =
        uploadError instanceof Error
          ? uploadError.message
          : "The document could not be uploaded.";
      setUploadStates((prev) => {
        const current = prev[documentType];
        if (!current) return prev;
        return {
          ...prev,
          [documentType]: {
            ...current,
            status: "error",
            errorMessage: msg,
          },
        };
      });
      setError(msg);
    } finally {
      setUploadingType(null);
    }
  }

  async function openDocument(document: VerificationDocument) {
    setError("");
    setOpeningDocId(document.id);
    try {
      const params = new URLSearchParams({ documentId: document.id });
      const response = await fetch(
        `/api/driver/verification/documents?${params}`,
        { cache: "no-store" }
      );
      const result = await readApiResponse<{
        signedUrl: string;
        expiresInSeconds: number;
      }>(response);
      setPreview({ document, signedUrl: result.signedUrl });
    } catch (openError) {
      setError(
        openError instanceof Error
          ? openError.message
          : "The document could not be opened."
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
      const response = await fetch(
        `/api/driver/verification/documents?${params}`,
        { cache: "no-store" }
      );
      const result = await readApiResponse<{ signedUrl: string }>(response);
      window.location.assign(result.signedUrl);
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : "The document download could not be prepared."
      );
    } finally {
      setDownloadDocId(null);
    }
  }

  async function submitApplication() {
    if (!currentApplication || missingTypes.length > 0 || uploadingType) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/driver/verification/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: currentApplication.id }),
      });
      const result = await readApiResponse<{
        application: VerificationApplication;
        adminNotified: boolean;
      }>(response);
      setData((previous) =>
        previous ? { ...previous, application: result.application } : previous
      );
      setConfirmSubmit(false);
      setMessage(
        result.adminNotified
          ? "Application submitted. TrustGO administrators have been notified. Online availability stays locked until approval."
          : "Application submitted for administrator review. Online availability stays locked until approval."
      );
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "The application could not be submitted. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const currentApplication = data?.application ?? null;
  const canUpload =
    currentApplication?.status !== "approved" &&
    currentApplication?.status !== "pending";
  const docsByType = new Map<DriverDocumentType, VerificationDocument[]>();
  for (const doc of data?.documents ?? []) {
    const existing = docsByType.get(doc.document_type) ?? [];
    existing.push(doc);
    docsByType.set(doc.document_type, existing);
  }
  const uploadedRequiredCount = REQUIRED_DRIVER_DOCUMENT_TYPES.filter(
    (type) => (docsByType.get(type)?.length ?? 0) > 0
  ).length;
  const missingTypes = REQUIRED_DRIVER_DOCUMENT_TYPES.filter(
    (type) => (docsByType.get(type)?.length ?? 0) === 0
  );
  const selectedVehicle = data?.vehicles.find((v) => v.id === vehicleId) ?? null;

  return (
    <main className="min-h-screen bg-[#f7fbf9] text-[#183b38]">
      <header className="border-b border-[#dcece5] bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="text-xl font-extrabold tracking-tight">
              Trust<span className="text-[#078879]">GO</span>
            </Link>
            <span className="rounded-full bg-[#e0f2eb] px-3 py-0.5 text-xs font-bold text-[#078879]">
              Driver Verification
            </span>
          </div>
          <Link
            href="/driver"
            className="rounded-xl border border-[#d7e6df] px-4 py-2 text-xs font-semibold text-[#315b55] transition hover:bg-[#f2f9f6]"
          >
            ← Back to Driver Portal
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Driver Document Verification
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-[#607a75]">
              Submit your identity and vehicle documents for TrustGO administrator review.
              Files are encrypted in private storage and accessed only via 60-second signed links.
            </p>
          </div>

          {data && !loading && (
            <div className="rounded-2xl border border-[#dcece5] bg-white px-4 py-3 text-right shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#607a75]">
                Required Progress
              </p>
              <p className="mt-0.5 text-lg font-extrabold text-[#078879]">
                {uploadedRequiredCount} / {REQUIRED_DRIVER_DOCUMENT_TYPES.length} Complete
              </p>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        )}
        {message && (
          <div
            role="status"
            className="rounded-xl border border-[#b8ddd0] bg-[#e0f2eb] p-4 text-sm font-medium text-[#066e62]"
          >
            {message}
          </div>
        )}

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {Array.from({ length: 4 }, (_, i) => (
              <div
                key={i}
                className="h-36 animate-pulse rounded-2xl border border-[#dcece5] bg-white"
              />
            ))}
          </div>
        ) : data ? (
          <>
            {/* Status & Vehicle Summary */}
            <section className="grid gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-[#607a75]">
                    Application Status
                  </h2>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold capitalize ${
                      currentApplication?.status === "approved"
                        ? "bg-emerald-50 text-emerald-700"
                        : currentApplication?.status === "rejected"
                          ? "bg-red-50 text-red-700"
                          : currentApplication?.status === "pending"
                            ? "bg-amber-50 text-amber-800"
                            : currentApplication?.status === "draft"
                              ? "bg-blue-50 text-blue-800"
                            : "bg-gray-100 text-gray-700"
                    }`}
                  >
                    {currentApplication?.status ?? "Not started"}
                  </span>
                </div>

                {!currentApplication && (
                  <p className="mt-3 text-sm leading-6 text-[#52716c]">
                    Upload your first document below to start your verification application.
                    Driver availability remains disabled until an administrator approves your documents and vehicle.
                  </p>
                )}

                {currentApplication?.status === "draft" && (
                  <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-sm text-blue-950">
                    <p className="font-bold">Draft · not sent for review</p>
                    <p className="mt-1 text-xs leading-5">
                      Upload and check all six required document types. Your application is sent only after you choose Submit Application for Review and confirm.
                    </p>
                  </div>
                )}

                {currentApplication?.status === "pending" && (
                  <div className="mt-3 space-y-2 text-sm text-[#52716c]">
                    <p>
                      Submitted{" "}
                      <span className="font-semibold text-[#183b38]">
                        {new Date(currentApplication.submitted_at).toLocaleString()}
                      </span>
                      .
                    </p>
                    {missingTypes.length === 0 ? (
                      <p className="rounded-xl bg-[#e0f2eb] p-3 text-xs font-semibold text-[#066e62]">
                        All 6 required documents are uploaded and awaiting administrator review.
                      </p>
                    ) : (
                      <p className="rounded-xl bg-amber-50 p-3 text-xs font-medium text-amber-900">
                      Missing ({missingTypes.length}):{" "}
                        {missingTypes
                          .map((t) => DRIVER_DOCUMENT_LABELS[t])
                          .join(", ")}
                      </p>
                    )}
                  </div>
                )}

                {currentApplication?.status === "rejected" && (
                  <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
                    <p className="font-bold">Rejection Reason</p>
                    <p className="mt-1">
                      {currentApplication.rejection_reason ||
                        "No reason was recorded."}
                    </p>
                    <p className="mt-2 text-xs">
                      Upload updated documents below to submit a new application for review.
                    </p>
                  </div>
                )}

                {currentApplication?.status === "approved" && (
                  <p className="mt-3 rounded-xl bg-emerald-50 p-3.5 text-sm font-medium text-emerald-800">
                    Your driver verification is approved. You can now go online from the{" "}
                    <Link href="/driver" className="font-bold underline">
                      Driver Portal
                    </Link>
                    .
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm">
                <h2 className="text-sm font-bold uppercase tracking-wider text-[#607a75]">
                  Application Vehicle
                </h2>
                {data.vehicles.length === 0 ? (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                    <p className="font-semibold">No vehicle registered yet.</p>
                    <p className="mt-1 text-xs">
                      Add your vehicle details in the{" "}
                      <Link href="/driver" className="font-bold underline">
                        Driver Portal
                      </Link>{" "}
                      before uploading documents.
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 space-y-3">
                    <select
                      aria-label="Select application vehicle"
                      value={vehicleId}
                      onChange={(event) => setVehicleId(event.target.value)}
                      disabled={
                        currentApplication?.status === "pending" ||
                        currentApplication?.status === "approved"
                      }
                      className="w-full rounded-xl border border-[#d7e6df] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#183b38] outline-none focus:border-[#078879] disabled:bg-[#f2f9f6] disabled:text-[#607a75]"
                    >
                      {data.vehicles.map((vehicle) => (
                        <option key={vehicle.id} value={vehicle.id}>
                          {[
                            vehicle.make,
                            vehicle.model,
                            vehicle.vehicle_type,
                            vehicle.color,
                            vehicle.registration_number,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </option>
                      ))}
                    </select>
                    {selectedVehicle && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f7fbf9] px-3.5 py-2.5 text-xs text-[#52716c]">
                        <span>
                          Category:{" "}
                          <strong className="text-[#183b38]">
                            {selectedVehicle.vehicle_type || "Standard"}
                          </strong>
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-semibold ${
                            selectedVehicle.is_verified
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-amber-50 text-amber-800"
                          }`}
                        >
                          {selectedVehicle.is_verified
                            ? "Vehicle Verified"
                            : "Vehicle Unverified"}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Upload Cards */}
            {data.vehicles.length > 0 && canUpload && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-extrabold">
                      Verification Documents
                    </h2>
                    <p className="text-xs text-[#607a75]">
                      Drag and drop or select files (JPEG, PNG, WebP; PDF allowed for identity & registration; max 10 MB).
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  {DRIVER_DOCUMENT_TYPES.map((documentType) => {
                    const isRequired = REQUIRED_DRIVER_DOCUMENT_TYPES.includes(
                      documentType
                    );
                    const isImageOnly = IMAGE_ONLY_TYPES.has(documentType);
                    const existingDocs = docsByType.get(documentType) ?? [];
                    const latestDoc = existingDocs[0] ?? null;
                    const uploadState = uploadStates[documentType];
                    const isDragging = dragOverType === documentType;
                    const isUploadingThis = uploadingType === documentType;

                    return (
                      <article
                        key={documentType}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverType(documentType);
                        }}
                        onDragLeave={() => setDragOverType(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverType(null);
                          if (uploadingType) return;
                          const dropped = Array.from(e.dataTransfer.files ?? []);
                          void uploadDocuments(documentType, dropped);
                        }}
                        className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-sm transition ${
                          isDragging
                            ? "border-[#078879] bg-[#e0f2eb]/30 ring-2 ring-[#078879]/20"
                            : latestDoc
                              ? "border-[#b8ddd0]"
                              : "border-[#dcece5]"
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-bold text-[#183b38]">
                                {DRIVER_DOCUMENT_LABELS[documentType]}
                              </h3>
                              <p className="mt-0.5 text-[11px] text-[#607a75]">
                                {isImageOnly
                                  ? "Accepted: JPEG, PNG, WebP"
                                  : "Accepted: PDF, JPEG, PNG, WebP"}
                                {documentType === "vehicle_photo"
                                  ? " · One clear image"
                                  : ""}
                              </p>
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                  isRequired
                                    ? "bg-[#e0f2eb] text-[#078879]"
                                    : "bg-gray-100 text-gray-600"
                                }`}
                              >
                                {isRequired ? "Required" : "Optional"}
                              </span>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                  latestDoc
                                    ? "bg-emerald-50 text-emerald-700"
                                    : isRequired
                                      ? "bg-amber-50 text-amber-800"
                                      : "bg-gray-50 text-gray-500"
                                }`}
                              >
                                {latestDoc
                                  ? existingDocs.length > 1
                                    ? `Uploaded · ${existingDocs.length} versions`
                                    : "Uploaded"
                                  : isRequired
                                    ? "Missing"
                                    : "Not added"}
                              </span>
                            </div>
                          </div>

                          {/* Upload Progress & File Details */}
                          {uploadState && (
                            <div className="mt-3 rounded-xl bg-[#f7fbf9] p-3 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-semibold text-[#183b38]">
                                  {uploadState.fileName}
                                </span>
                                <span className="shrink-0 text-[#607a75]">
                                  {formatBytes(uploadState.fileSize)}
                                </span>
                              </div>
                              {uploadState.status === "uploading" && (
                                <div className="mt-2">
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#dcece5]">
                                    <div
                                      className="h-full bg-[#078879] transition-all"
                                      style={{ width: `${uploadState.progress}%` }}
                                    />
                                  </div>
                                  <p className="mt-1 text-[11px] text-[#078879]">
                                    Uploading… {uploadState.progress}%
                                  </p>
                                </div>
                              )}
                              {uploadState.status === "success" && (
                                <p className="mt-1 font-semibold text-emerald-700">
                                  Confirmed stored in private bucket
                                </p>
                              )}
                              {uploadState.status === "error" && (
                                <p className="mt-1 font-semibold text-red-700">
                                  {uploadState.errorMessage || "Upload failed"}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="mt-4">
                          <label
                            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-4 text-center text-xs transition ${
                              uploadingType
                                ? "cursor-not-allowed border-gray-200 bg-gray-50 text-gray-400"
                                : "border-[#b8ddd0] bg-[#f7fbf9] text-[#315b55] hover:border-[#078879] hover:bg-[#e0f2eb]/40"
                            }`}
                          >
                            <span className="font-bold text-[#078879]">
                              {isUploadingThis
                                ? "Uploading to secure storage…"
                                : latestDoc
                                  ? documentType === "vehicle_photo"
                                    ? "+ Add or replace vehicle photo"
                                    : "Replace uploaded file"
                                  : "Drop file here or click to browse"}
                            </span>
                            <span className="mt-0.5 text-[11px] text-[#718c85]">
                              Max 10 MB · Private encrypted storage
                            </span>
                            <input
                              type="file"
                              accept={
                                isImageOnly
                                  ? "image/jpeg,image/png,image/webp"
                                  : "application/pdf,image/jpeg,image/png,image/webp"
                              }
                              disabled={Boolean(uploadingType)}
                              onChange={(event) => {
                                const input = event.currentTarget;
                                const files = Array.from(input.files ?? []);
                                input.value = "";
                                void uploadDocuments(documentType, files);
                              }}
                              className="sr-only"
                            />
                          </label>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {currentApplication?.status === "draft" && (
              <section className="rounded-2xl border border-[#b8ddd0] bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-extrabold">Ready to request review?</h2>
                    <p className="mt-1 text-sm text-[#607a75]">
                      {missingTypes.length === 0
                        ? "All six required document types are present. Check them, then submit when you are ready."
                        : `Upload ${missingTypes.length} more required ${missingTypes.length === 1 ? "document type" : "document types"} to continue.`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={missingTypes.length > 0 || Boolean(uploadingType) || submitting}
                    onClick={() => setConfirmSubmit(true)}
                    className="rounded-xl bg-[#078879] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#066e62] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Submit Application for Review
                  </button>
                </div>
                <p className="mt-3 text-xs text-[#607a75]">
                  Online availability stays locked until an administrator approves your application and verifies the vehicle.
                </p>
              </section>
            )}

            {/* Submitted Documents List with Signed URL Access */}
            {data.documents.length > 0 && (
              <section className="rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-extrabold">
                      Submitted Documents ({data.documents.length})
                    </h2>
                    <p className="text-xs text-[#607a75]">
                      Open your submitted files using temporary 60-second signed links.
                    </p>
                  </div>
                </div>

                <ul className="mt-4 divide-y divide-[#eef5f2] rounded-xl border border-[#e3eee9]">
                  {data.documents.map((document) => (
                    <li
                      key={document.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-sm"
                    >
                      <div>
                        <p className="font-bold text-[#183b38]">
                          {DRIVER_DOCUMENT_LABELS[document.document_type]}
                        </p>
                        <p className="mt-0.5 text-xs text-[#607a75]">
                          {document.content_type} · {formatBytes(document.size_bytes)} ·{" "}
                          {new Date(document.created_at).toLocaleString()}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={openingDocId === document.id}
                        onClick={() => void openDocument(document)}
                        className="rounded-lg border border-[#078879] px-3 py-1.5 text-xs font-bold text-[#078879] transition hover:bg-[#e0f2eb] disabled:opacity-50"
                      >
                        {openingDocId === document.id ? "Opening preview…" : "Preview securely"}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ) : null}
      </div>
      {confirmSubmit && currentApplication?.status === "draft" && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/60 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="submit-verification-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h2 id="submit-verification-title" className="text-lg font-extrabold text-[#183b38]">
              Submit application for review?
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#607a75]">
              TrustGO administrators will review your six required documents and vehicle. After submission, you cannot replace documents until an administrator makes a decision. You must remain offline until approval.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmit(false)}
                className="rounded-xl border border-[#d7e6df] px-4 py-2.5 text-sm font-semibold text-[#315b55] disabled:opacity-50"
              >
                Keep editing
              </button>
              <button
                type="button"
                disabled={submitting || missingTypes.length > 0 || Boolean(uploadingType)}
                onClick={() => void submitApplication()}
                className="rounded-xl bg-[#078879] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              >
                {submitting ? "Submitting…" : "Confirm submission"}
              </button>
            </div>
          </section>
        </div>
      )}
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
    </main>
  );
}
