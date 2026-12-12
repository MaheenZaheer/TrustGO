"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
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
  status: "pending" | "approved" | "rejected";
  submitted_at: string;
  reviewed_at: string | null;
  rejection_reason: string | null;
};

type VerificationData = {
  application: VerificationApplication | null;
  documents: VerificationDocument[];
  vehicles: Vehicle[];
};

export default function DriverVerificationPage() {
  const [data, setData] = useState<VerificationData | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploadingType, setUploadingType] = useState<DriverDocumentType | null>(null);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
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

  async function loadVerification() {
    try {
      const verification = await fetchVerification();
      setData(verification);
      setVehicleId(
        verification.application?.vehicle_id ?? verification.vehicles[0]?.id ?? ""
      );
    } finally {
      setLoading(false);
    }
  }

  async function uploadDocuments(
    documentType: DriverDocumentType,
    files: File[]
  ) {
    if (!vehicleId || files.length === 0) return;
    setUploadingType(documentType);
    setError("");
    setMessage("");
    try {
      for (const file of files) {
        if (file.size > DRIVER_DOCUMENT_MAX_SIZE) {
          throw new Error(`${file.name} is larger than 10 MB.`);
        }
        const formData = new FormData();
        formData.set("vehicleId", vehicleId);
        formData.set("documentType", documentType);
        formData.set("file", file);

        const response = await fetch("/api/driver/verification/documents", {
          method: "POST",
          body: formData,
        });
        await readApiResponse<{ document: VerificationDocument }>(response);
      }
      setMessage("Document upload complete. Your application remains pending review.");
      setLoading(true);
      await loadVerification();
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "The document could not be uploaded."
      );
    } finally {
      setUploadingType(null);
    }
  }

  async function openDocument(documentId: string) {
    setError("");
    try {
      const params = new URLSearchParams({ documentId });
      const response = await fetch(
        `/api/driver/verification/documents?${params}`,
        { cache: "no-store" }
      );
      const result = await readApiResponse<{
        signedUrl: string;
        expiresInSeconds: number;
      }>(response);
      setSignedUrls((current) => ({ ...current, [documentId]: result.signedUrl }));
    } catch (openError) {
      setError(
        openError instanceof Error
          ? openError.message
          : "The document could not be opened."
      );
    }
  }

  const currentApplication = data?.application ?? null;
  const canUpload = currentApplication?.status !== "approved";
  const currentDocumentTypes = new Set(
    data?.documents.map((document) => document.document_type) ?? []
  );
  const missingTypes = REQUIRED_DRIVER_DOCUMENT_TYPES.filter(
    (documentType) => !currentDocumentTypes.has(documentType)
  );

  return (
    <main className="min-h-screen bg-[#f7fbf9] px-4 py-8 text-[#183b38] sm:px-6">
      <div className="mx-auto max-w-3xl">
        <Link href="/driver" className="text-sm font-semibold text-[#078879]">
          ← Back to driver portal
        </Link>
        <header className="mb-6 mt-4">
          <h1 className="text-3xl font-extrabold">Driver verification</h1>
          <p className="mt-2 text-sm leading-6 text-[#607a75]">
            Upload the documents needed for TrustGO review. Files are stored in a
            private bucket and are not visible to passengers.
          </p>
        </header>

        {error && (
          <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-700">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="mb-4 rounded-xl bg-[#e0f2eb] p-4 text-sm text-[#066e62]">
            {message}
          </p>
        )}

        {loading ? (
          <p className="rounded-2xl border border-[#dcece5] bg-white p-6 text-[#607a75]">
            Loading verification status…
          </p>
        ) : data ? (
          <>
            <section className="mb-5 rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm">
              <h2 className="font-bold">Application status</h2>
              <p className="mt-2 capitalize">
                {currentApplication?.status ?? "Not submitted"}
              </p>
              {currentApplication?.status === "pending" && (
                <p className="mt-1 text-sm text-[#607a75]">
                  Submitted {new Date(currentApplication.submitted_at).toLocaleString()}.
                  Keep this page open to add any missing documents before review.
                </p>
              )}
              {currentApplication?.status === "rejected" && (
                <div className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
                  <p className="font-semibold">Rejection reason</p>
                  <p className="mt-1">
                    {currentApplication.rejection_reason || "No reason was recorded."}
                  </p>
                  <p className="mt-2">
                    To reapply, upload the required documents again.
                  </p>
                </div>
              )}
              {currentApplication?.status === "approved" && (
                <p className="mt-1 text-sm text-[#607a75]">
                  Your application was approved. Contact TrustGO support if your
                  vehicle information changes.
                </p>
              )}
            </section>

            {data.vehicles.length === 0 ? (
              <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
                Add your vehicle in the{" "}
                <Link href="/driver" className="font-semibold underline">
                  driver portal
                </Link>{" "}
                before submitting verification documents.
              </section>
            ) : canUpload ? (
              <section className="rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm">
                <h2 className="font-bold">Required documents</h2>
                <p className="mt-1 text-sm text-[#607a75]">
                  PDF or JPEG/PNG/WebP for identity and registration documents.
                  Photos must be JPEG/PNG/WebP. Maximum 10 MB per file.
                </p>

                <label className="mt-4 block text-sm font-medium">
                  Application vehicle
                  <select
                    value={vehicleId}
                    onChange={(event) => setVehicleId(event.target.value)}
                    disabled={currentApplication?.status === "pending"}
                    className="mt-1 block w-full rounded-lg border border-[#d7e6df] px-3 py-2 disabled:bg-gray-100"
                  >
                    {data.vehicles.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>
                        {[vehicle.make, vehicle.model, vehicle.vehicle_type]
                          .filter(Boolean)
                          .join(" · ")}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="mt-5 space-y-4">
                  {DRIVER_DOCUMENT_TYPES.map((documentType) => (
                    <label
                      key={documentType}
                      className="block rounded-xl border border-gray-200 p-4 text-sm"
                    >
                      <span className="font-semibold">
                        {DRIVER_DOCUMENT_LABELS[documentType]}
                      </span>
                      {documentType === "live_selfie" && (
                        <span className="mt-1 block text-xs text-gray-500">
                          Optional in the current workflow; this does not verify liveness.
                        </span>
                      )}
                      {documentType === "vehicle_photo" && (
                        <span className="mt-1 block text-xs text-gray-500">
                          Upload one or more photographs.
                        </span>
                      )}
                      <input
                        type="file"
                        accept={
                          documentType === "vehicle_photo" ||
                          documentType === "profile_photo" ||
                          documentType === "live_selfie"
                            ? "image/jpeg,image/png,image/webp"
                            : "application/pdf,image/jpeg,image/png,image/webp"
                        }
                        multiple={documentType === "vehicle_photo"}
                        disabled={Boolean(uploadingType)}
                        onChange={(event) => {
                          const input = event.currentTarget;
                          const files = Array.from(input.files ?? []);
                          input.value = "";
                          void uploadDocuments(documentType, files);
                        }}
                        className="mt-2 block w-full text-sm"
                      />
                      {uploadingType === documentType && (
                        <span className="mt-2 block text-xs text-[#078879]">
                          Uploading…
                        </span>
                      )}
                    </label>
                  ))}
                </div>
                {currentApplication?.status !== "pending" && (
                  <p className="mt-4 text-xs leading-5 text-[#607a75]">
                    The first upload starts a pending application. Required documents:
                    CNIC front and back, driving licence, vehicle registration, at
                    least one vehicle photo, and driver profile photo.
                  </p>
                )}
              </section>
            ) : null}

            {data.documents.length > 0 && (
              <section className="mt-5 rounded-2xl border border-[#dcece5] bg-white p-5 shadow-sm">
                <h2 className="font-bold">Submitted documents</h2>
                {currentApplication?.status === "pending" && (
                  <p className="mt-1 text-xs text-[#607a75]">
                    {missingTypes.length === 0
                      ? "All required document types are present."
                      : `Still required: ${missingTypes
                          .map((type) => DRIVER_DOCUMENT_LABELS[type])
                          .join(", ")}`}
                  </p>
                )}
                <ul className="mt-3 space-y-2">
                  {data.documents.map((document) => (
                    <li
                      key={document.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#f7fbf9] p-3 text-sm"
                    >
                      <span>
                        {DRIVER_DOCUMENT_LABELS[document.document_type]} ·{" "}
                        {Math.ceil(document.size_bytes / 1024)} KB
                      </span>
                      {signedUrls[document.id] ? (
                        <span className="flex gap-3">
                          <a
                            href={signedUrls[document.id]}
                            target="_blank"
                            rel="noopener noreferrer"
                            referrerPolicy="no-referrer"
                            className="font-semibold text-[#078879] underline"
                          >
                            Open (expires in 60 sec)
                          </a>
                          <button
                            type="button"
                            onClick={() => void openDocument(document.id)}
                            className="font-semibold text-gray-600 underline"
                          >
                            Refresh link
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openDocument(document.id)}
                          className="font-semibold text-[#078879] underline"
                        >
                          View my document
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
