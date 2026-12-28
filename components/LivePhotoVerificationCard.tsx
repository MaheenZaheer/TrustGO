"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readApiResponse } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import type { LivePhotoVerificationState } from "@/lib/live-photo-verification";

type LivePhotoVerificationCardProps = {
  rideId: string;
  role: "passenger" | "driver";
  onStatusChange?: (state: LivePhotoVerificationState | null) => void;
  onRideCancelled?: () => void;
};

export function LivePhotoVerificationCard({
  rideId,
  role,
  onStatusChange,
  onRideCancelled,
}: LivePhotoVerificationCardProps) {
  const supabase = useMemo(() => createClient(), []);
  const [state, setState] = useState<LivePhotoVerificationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showDisapproveForm, setShowDisapproveForm] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  const onRideCancelledRef = useRef(onRideCancelled);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    onRideCancelledRef.current = onRideCancelled;
  }, [onRideCancelled]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const loadVerification = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/rides/photo-verification?rideId=${encodeURIComponent(rideId)}`,
        { cache: "no-store" }
      );
      const data = await readApiResponse<{
        verification: LivePhotoVerificationState;
      }>(response);
      setState(data.verification);
      onStatusChangeRef.current?.(data.verification);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Live photo verification status could not be loaded."
      );
    } finally {
      setLoading(false);
    }
  }, [rideId]);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      setNotice("");
      setShowDisapproveForm(false);
      setReason("");
      void loadVerification();
    }, 0);

    const intervalId = window.setInterval(() => {
      void loadVerification();
    }, 15_000);

    const channel = supabase
      .channel(`live-photo-${rideId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ride_photo_verifications",
          filter: `ride_id=eq.${rideId}`,
        },
        () => {
          void loadVerification();
        }
      )
      .subscribe();

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      void supabase.removeChannel(channel);
      onStatusChangeRef.current?.(null);
    };
  }, [supabase, rideId, loadVerification]);

  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  }, [cameraOpen]);

  async function startCamera() {
    setError("");
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setError(
        "Live camera access is unavailable in this browser. Open TrustGO in a browser with webcam/camera access over HTTPS or localhost."
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch {
      setError(
        "Camera permission was denied or no camera was found. Allow camera access in your browser to take a live verification photo."
      );
    }
  }

  async function uploadPhotoFile(file: File) {
    setUploading(true);
    setError("");
    setNotice("");
    try {
      const formData = new FormData();
      formData.set("rideId", rideId);
      formData.set("file", file);

      const response = await fetch("/api/rides/photo-verification", {
        method: "POST",
        body: formData,
      });
      const data = await readApiResponse<{
        verification: LivePhotoVerificationState;
      }>(response);
      setState(data.verification);
      onStatusChangeRef.current?.(data.verification);
      stopCamera();
      setNotice(
        `Your live photo has been uploaded securely for the ${
          role === "passenger" ? "driver" : "passenger"
        } to verify.`
      );
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "Your live photo could not be uploaded."
      );
    } finally {
      setUploading(false);
    }
  }

  async function captureFromCamera() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setError("Camera is still warming up. Please try capturing again.");
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("Could not capture a photo from the camera.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", 0.85);
    });
    if (!blob) {
      setError("Could not encode the captured photo.");
      return;
    }

    const file = new File([blob], `${role}-live-photo.jpg`, {
      type: "image/jpeg",
    });
    await uploadPhotoFile(file);
  }

  async function submitDecision(decision: "approved" | "disapproved") {
    setDeciding(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/rides/photo-verification/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rideId,
          decision,
          ...(decision === "disapproved" ? { reason: reason.trim() } : {}),
        }),
      });
      const result = await readApiResponse<{
        decision: "approved" | "disapproved";
        bothApproved: boolean;
        fraudReported: boolean;
        rideCancelled: boolean;
      }>(response);

      setShowDisapproveForm(false);
      await loadVerification();

      if (decision === "approved") {
        setNotice(
          result.bothApproved
            ? "Both photos approved! You can now proceed with the 4-digit Ride PIN."
            : `You approved the ${
                role === "passenger" ? "driver" : "passenger"
              }'s photo. Waiting for their approval.`
        );
      } else {
        setNotice(
          "Disapproved & fraud report sent to TrustGO administrators. This ride has been cancelled."
        );
        onRideCancelledRef.current?.();
      }
    } catch (decisionError) {
      setError(
        decisionError instanceof Error
          ? decisionError.message
          : "Your verification decision could not be saved."
      );
    } finally {
      setDeciding(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-[#cde5dc] bg-white p-4 text-xs text-[#607a75]">
        Loading live photo identity verification...
      </div>
    );
  }

  if (!state?.requiredForRide) {
    return null;
  }

  const peerRole = role === "passenger" ? "driver" : "passenger";
  const myPhotoUploaded =
    role === "passenger"
      ? state.passengerPhotoUploaded
      : state.driverPhotoUploaded;
  const myPhotoUrl =
    role === "passenger" ? state.passengerPhotoUrl : state.driverPhotoUrl;
  const peerPhotoUploaded =
    role === "passenger"
      ? state.driverPhotoUploaded
      : state.passengerPhotoUploaded;
  const peerPhotoUrl =
    role === "passenger" ? state.driverPhotoUrl : state.passengerPhotoUrl;
  const myDecision =
    role === "passenger" ? state.passengerDecision : state.driverDecision;
  const myConfirmed =
    role === "passenger" ? state.passengerConfirmed : state.driverConfirmed;
  const peerConfirmed =
    role === "passenger" ? state.driverConfirmed : state.passengerConfirmed;
  const bothApproved =
    state.passengerConfirmed &&
    state.driverConfirmed &&
    !state.mismatchBlocked;

  return (
    <section
      aria-label="Female ride live photo verification"
      className={`space-y-4 rounded-xl border p-4 ${
        state.mismatchBlocked
          ? "border-red-300 bg-red-50/70"
          : bothApproved
            ? "border-emerald-300 bg-emerald-50/60"
            : "border-[#078879]/40 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#078879]">
            Live Identity Photo Verification
          </p>
          <p className="mt-0.5 text-xs text-[#52716c]">
            Because a female passenger or driver is on this ride, both must send
            a live photo and approve the other person before the Ride PIN can
            start the trip. Photos are private and expire shortly after viewing.
          </p>
        </div>

        <span
          className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold ${
            state.mismatchBlocked
              ? "bg-red-100 text-red-700"
              : bothApproved
                ? "bg-emerald-100 text-emerald-800"
                : "bg-amber-100 text-amber-800"
          }`}
        >
          {state.mismatchBlocked
            ? "Fraud Reported — Blocked"
            : bothApproved
              ? "Both Approved"
              : "Verification Required"}
        </span>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-[#b8ddd0] bg-[#e0f2eb] p-2.5 text-xs font-medium text-[#066e62]"
        >
          {notice}
        </p>
      )}

      {state.mismatchBlocked && (
        <div className="rounded-xl border border-red-200 bg-white p-3 text-xs text-red-800">
          <p className="font-bold">
            Identity Verification Failed — Ride Blocked & Reported to Admin
          </p>
          <p className="mt-1">
            {state.mismatchReason ||
              "A participant disapproved the live photo and reported an identity mismatch."}
          </p>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {/* Own Live Photo */}
        <div className="space-y-3 rounded-xl border border-[#e3eee9] bg-[#f7fbf9] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#183b38]">
              1. Your Live Photo ({role})
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                myPhotoUploaded
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {myPhotoUploaded ? "Sent" : "Needed"}
            </span>
          </div>

          {cameraOpen ? (
            <div className="space-y-2">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="aspect-square w-full max-w-[260px] rounded-xl border border-[#cde5dc] bg-black object-cover"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void captureFromCamera()}
                  className="rounded-xl bg-[#078879] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#066e62] disabled:opacity-50"
                >
                  {uploading ? "Uploading..." : "Capture & Send Photo"}
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="rounded-xl border border-[#d7e6df] bg-white px-3 py-2 text-xs font-semibold text-[#52716c]"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              {myPhotoUrl ? (
                <div className="relative h-44 w-full overflow-hidden rounded-xl border border-[#dcece5] bg-white">
                  <Image
                    src={myPhotoUrl}
                    alt={`Your uploaded ${role} verification photo`}
                    fill
                    unoptimized
                    referrerPolicy="no-referrer"
                    className="object-cover"
                  />
                </div>
              ) : (
                <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-[#b8ddd0] bg-white px-3 text-center text-xs text-[#607a75]">
                  No live photo uploaded yet.
                </div>
              )}

              {!state.mismatchBlocked && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => void startCamera()}
                    className="rounded-xl bg-[#078879] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#066e62] disabled:opacity-50"
                  >
                    {uploading
                      ? "Sending..."
                      : myPhotoUploaded
                        ? "Retake Live Photo"
                        : "Take Live Photo"}
                  </button>
                </div>
              )}
            </>
          )}

          <p className="text-[11px] text-[#607a75]">
            {peerConfirmed
              ? `The ${peerRole} approved your photo.`
              : `Waiting for the ${peerRole} to approve your photo.`}
          </p>
        </div>

        {/* Peer Live Photo & Approve / Disapprove */}
        <div className="space-y-3 rounded-xl border border-[#e3eee9] bg-[#f7fbf9] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#183b38]">
              2. Verify {peerRole} Photo
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                myConfirmed
                  ? "bg-emerald-100 text-emerald-800"
                  : myDecision === "disapproved"
                    ? "bg-red-100 text-red-700"
                    : "bg-gray-100 text-gray-700"
              }`}
            >
              {myConfirmed
                ? "Approved"
                : myDecision === "disapproved"
                  ? "Disapproved"
                  : peerPhotoUploaded
                    ? "Ready to Review"
                    : "Waiting"}
            </span>
          </div>

          {peerPhotoUrl ? (
            <div className="relative h-44 w-full overflow-hidden rounded-xl border border-[#dcece5] bg-white">
              <Image
                src={peerPhotoUrl}
                alt={`Live verification photo submitted by ${peerRole}`}
                fill
                unoptimized
                referrerPolicy="no-referrer"
                className="object-cover"
              />
            </div>
          ) : (
            <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-[#b8ddd0] bg-white px-3 text-center text-xs text-[#607a75]">
              Waiting for the {peerRole} to send their live photo...
            </div>
          )}

          {peerPhotoUploaded && !state.mismatchBlocked && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={deciding || myConfirmed}
                  onClick={() => void submitDecision("approved")}
                  className="rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {myConfirmed
                    ? "Approved ✓"
                    : deciding
                      ? "Saving..."
                      : "Approve Identity"}
                </button>
                <button
                  type="button"
                  disabled={deciding}
                  onClick={() => setShowDisapproveForm((open) => !open)}
                  className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                >
                  Disapprove (Report Fraud)
                </button>
              </div>

              {showDisapproveForm && (
                <div className="space-y-2 rounded-xl border border-red-200 bg-white p-3">
                  <p className="text-[11px] font-bold text-red-700">
                    Confirm Fraud Report to TrustGO Admins
                  </p>
                  <p className="text-[11px] text-[#607a75]">
                    Disapproving cancels this ride immediately and notifies
                    administrators that the {peerRole} failed female identity
                    verification so they can deactivate the account.
                  </p>
                  <textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    maxLength={500}
                    rows={2}
                    placeholder={`Reason (e.g. The ${peerRole} in the photo is not female)`}
                    className="w-full rounded-lg border border-red-200 p-2 text-xs outline-none focus:border-red-500"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={deciding}
                      onClick={() => void submitDecision("disapproved")}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {deciding
                        ? "Reporting..."
                        : "Confirm Disapprove & Report"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDisapproveForm(false)}
                      className="rounded-lg border border-[#d7e6df] px-3 py-1.5 text-xs font-semibold text-[#52716c]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <p className="text-[11px] text-[#718c85]">
        Live photos are captured directly from the device camera to help verify
        identity visually — this is peer confirmation, not automated AI liveness
        detection. If you ever feel unsafe, trigger SOS or contact local
        emergency services.
      </p>
    </section>
  );
}
