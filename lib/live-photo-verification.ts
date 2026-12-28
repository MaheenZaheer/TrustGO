export const LIVE_PHOTO_BUCKET = "trustgo-live-verification";
export const LIVE_PHOTO_MAX_SIZE = 5 * 1024 * 1024;
export const LIVE_PHOTO_SIGNED_URL_SECONDS = 60;

export const ALLOWED_LIVE_PHOTO_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type LivePhotoMimeType = (typeof ALLOWED_LIVE_PHOTO_MIME_TYPES)[number];

export type LivePhotoDecision = "approved" | "disapproved";

export type LivePhotoVerificationState = {
  rideId: string;
  requiredForRide: boolean;
  passengerPhotoUploaded: boolean;
  driverPhotoUploaded: boolean;
  passengerPhotoUrl: string | null;
  driverPhotoUrl: string | null;
  passengerConfirmed: boolean;
  driverConfirmed: boolean;
  passengerDecision: LivePhotoDecision | null;
  driverDecision: LivePhotoDecision | null;
  passengerConfirmedAt: string | null;
  driverConfirmedAt: string | null;
  mismatchBlocked: boolean;
  mismatchReportedRole: "passenger" | "driver" | null;
  mismatchReason: string | null;
  mismatchReportedAt: string | null;
  signedUrlExpiresInSeconds: number;
};

export function isFemaleRideRequiringLivePhoto(ride: {
  ride_category?: string | null;
  ride_type?: string | null;
  driver_gender_preference?: string | null;
}): boolean {
  const category = String(ride.ride_category ?? ride.ride_type ?? "")
    .trim()
    .toLowerCase();
  const preference = String(ride.driver_gender_preference ?? "")
    .trim()
    .toLowerCase();
  return category === "women driver" || preference === "female";
}

export function isLivePhotoRequiredForParticipants(params: {
  ride: {
    ride_category?: string | null;
    ride_type?: string | null;
    driver_gender_preference?: string | null;
  };
  passengerGender?: string | null;
  driverGender?: string | null;
}): boolean {
  const pGender = String(params.passengerGender ?? "").trim().toLowerCase();
  const dGender = String(params.driverGender ?? "").trim().toLowerCase();
  return (
    pGender === "female" ||
    dGender === "female" ||
    isFemaleRideRequiringLivePhoto(params.ride)
  );
}

export function isAllowedLivePhotoMimeType(
  value: string
): value is LivePhotoMimeType {
  return ALLOWED_LIVE_PHOTO_MIME_TYPES.some((type) => type === value);
}

export function formatSafetyAlertDetails(details: unknown): string {
  if (typeof details === "string") return details;
  if (details && typeof details === "object") {
    const record = details as Record<string, unknown>;
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message;
    }
    if (typeof record.reason === "string" && record.reason.trim()) {
      return record.reason;
    }
    if (typeof record.details === "string" && record.details.trim()) {
      return record.details;
    }
    try {
      return JSON.stringify(details);
    } catch {
      return "Safety alert details recorded.";
    }
  }
  return "";
}
