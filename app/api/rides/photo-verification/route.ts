import { randomUUID } from "node:crypto";
import { requireAuthenticatedUser } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUuid } from "@/lib/api/validation";
import {
  isAllowedLivePhotoMimeType,
  isLivePhotoRequiredForParticipants,
  LIVE_PHOTO_MAX_SIZE,
  LIVE_PHOTO_SIGNED_URL_SECONDS,
  type LivePhotoDecision,
  type LivePhotoVerificationState,
} from "@/lib/live-photo-verification";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  createPrivateLivePhotoSignedUrl,
  describeLivePhotoStorageError,
  removePrivateLivePhoto,
  uploadPrivateLivePhoto,
} from "@/lib/supabase/live-verification-storage";

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

async function matchesImageSignature(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (file.type === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (file.type === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (file.type === "image/webp") {
    return (
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
    );
  }
  return false;
}

type VerificationRow = {
  ride_id: string;
  required_for_ride: boolean;
  passenger_photo_path: string | null;
  driver_photo_path: string | null;
  passenger_confirmed: boolean;
  driver_confirmed: boolean;
  passenger_decision?: LivePhotoDecision | null;
  driver_decision?: LivePhotoDecision | null;
  passenger_confirmed_at: string | null;
  driver_confirmed_at: string | null;
  mismatch_blocked: boolean;
  mismatch_reported_role?: "passenger" | "driver" | null;
  mismatch_reason?: string | null;
  mismatch_reported_at?: string | null;
};

async function buildVerificationState(
  rideId: string,
  requiredFallback: boolean,
  row: VerificationRow | null
): Promise<LivePhotoVerificationState> {
  const passengerPath = row?.passenger_photo_path ?? null;
  const driverPath = row?.driver_photo_path ?? null;

  let passengerPhotoUrl: string | null = null;
  let driverPhotoUrl: string | null = null;

  const [pUrlResult, dUrlResult] = await Promise.all([
    passengerPath
      ? createPrivateLivePhotoSignedUrl(passengerPath).catch(() => null)
      : Promise.resolve(null),
    driverPath
      ? createPrivateLivePhotoSignedUrl(driverPath).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (pUrlResult && !pUrlResult.error && pUrlResult.data?.signedUrl) {
    passengerPhotoUrl = pUrlResult.data.signedUrl;
  }
  if (dUrlResult && !dUrlResult.error && dUrlResult.data?.signedUrl) {
    driverPhotoUrl = dUrlResult.data.signedUrl;
  }

  return {
    rideId,
    requiredForRide: row ? Boolean(row.required_for_ride) : requiredFallback,
    passengerPhotoUploaded: Boolean(passengerPath),
    driverPhotoUploaded: Boolean(driverPath),
    passengerPhotoUrl,
    driverPhotoUrl,
    passengerConfirmed: row?.passenger_confirmed === true,
    driverConfirmed: row?.driver_confirmed === true,
    passengerDecision: row?.passenger_decision ?? null,
    driverDecision: row?.driver_decision ?? null,
    passengerConfirmedAt: row?.passenger_confirmed_at ?? null,
    driverConfirmedAt: row?.driver_confirmed_at ?? null,
    mismatchBlocked: row?.mismatch_blocked === true,
    mismatchReportedRole: row?.mismatch_reported_role ?? null,
    mismatchReason: row?.mismatch_reason ?? null,
    mismatchReportedAt: row?.mismatch_reported_at ?? null,
    signedUrlExpiresInSeconds: LIVE_PHOTO_SIGNED_URL_SECONDS,
  };
}

export async function GET(request: Request) {
  try {
    const { supabase, user, profile } = await requireAuthenticatedUser(request);
    const rideId = requireUuid(
      new URL(request.url).searchParams.get("rideId"),
      "booking"
    );

    const { data: ride, error: rideError } = await supabase
      .schema("public")
      .from("rides")
      .select("id, passenger_id, driver_id, status, ride_category, ride_type, driver_gender_preference")
      .eq("id", rideId)
      .maybeSingle();

    if (rideError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Ride verification status could not be loaded.",
        500,
        rideError
      );
    }

    const isParticipant =
      ride && (ride.passenger_id === user.id || ride.driver_id === user.id);
    if (!ride || (!isParticipant && profile.role !== "admin")) {
      throw new ApiError("BOOKING_NOT_FOUND", "Booking not found.", 404);
    }

    let adminClient;
    try {
      adminClient = createServiceRoleClient();
    } catch (configError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Live photo verification is not configured on the server.",
        503,
        configError
      );
    }

    const participantIds = [ride.passenger_id, ride.driver_id].filter(
      (id): id is string => typeof id === "string"
    );
    let passengerGender: string | null = null;
    let driverGender: string | null = null;
    if (participantIds.length > 0) {
      const { data: participants } = await adminClient
        .schema("public")
        .from("users")
        .select("id, gender")
        .in("id", participantIds);
      for (const participant of participants ?? []) {
        if (participant.id === ride.passenger_id) {
          passengerGender = participant.gender ?? null;
        }
        if (participant.id === ride.driver_id) {
          driverGender = participant.gender ?? null;
        }
      }
    }
    const requiredFallback = isLivePhotoRequiredForParticipants({
      ride,
      passengerGender,
      driverGender,
    });

    const { data: row, error: verError } = await adminClient
      .schema("public")
      .from("ride_photo_verifications")
      .select(
        "ride_id, required_for_ride, passenger_photo_path, driver_photo_path, passenger_confirmed, driver_confirmed, passenger_decision, driver_decision, passenger_confirmed_at, driver_confirmed_at, mismatch_blocked, mismatch_reported_role, mismatch_reason, mismatch_reported_at"
      )
      .eq("ride_id", rideId)
      .maybeSingle();

    if (verError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Live photo verification details could not be loaded.",
        500,
        verError
      );
    }

    const verification = await buildVerificationState(
      rideId,
      requiredFallback,
      row as VerificationRow | null
    );
    return apiPrivateSuccess({ verification });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/rides/photo-verification");
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireAuthenticatedUser(request);
    enforceRateLimit({
      key: "rides:photo:upload",
      identifier: user.id,
      maxRequests: 15,
      windowMs: 60_000,
    });
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new ApiError(
        "INVALID_REQUEST",
        "A valid live photo upload is required.",
        400
      );
    }

    const rideId = requireUuid(formData.get("rideId"), "booking");
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Capture or select a live verification photo first.",
        400
      );
    }
    if (file.size < 1 || file.size > LIVE_PHOTO_MAX_SIZE) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Live verification photo must be smaller than 5 MB.",
        400
      );
    }
    if (!isAllowedLivePhotoMimeType(file.type)) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Only JPEG, PNG, and WebP images are supported.",
        400
      );
    }
    if (!(await matchesImageSignature(file))) {
      throw new ApiError(
        "INVALID_REQUEST",
        "The uploaded file contents do not match a valid image.",
        400
      );
    }

    const { data: ride, error: rideError } = await supabase
      .schema("public")
      .from("rides")
      .select(
        "id, passenger_id, driver_id, status, ride_category, ride_type, driver_gender_preference"
      )
      .eq("id", rideId)
      .maybeSingle();

    if (rideError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your booking could not be verified.",
        500,
        rideError
      );
    }
    if (
      !ride ||
      (ride.passenger_id !== user.id && ride.driver_id !== user.id)
    ) {
      throw new ApiError("BOOKING_NOT_FOUND", "Booking not found.", 404);
    }
    if (ride.status !== "accepted") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Live photo verification is only available after a driver accepts and before the ride starts.",
        409
      );
    }
    const uploaderRole = ride.passenger_id === user.id ? "passenger" : "driver";
    let serviceClient;
    try {
      serviceClient = createServiceRoleClient();
    } catch (configError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Live photo verification is not configured on the server.",
        503,
        configError
      );
    }

    const participantIds = [ride.passenger_id, ride.driver_id].filter(
      (id): id is string => typeof id === "string"
    );
    let passengerGender: string | null = null;
    let driverGender: string | null = null;
    if (participantIds.length > 0) {
      const { data: participants } = await serviceClient
        .schema("public")
        .from("users")
        .select("id, gender")
        .in("id", participantIds);
      for (const participant of participants ?? []) {
        if (participant.id === ride.passenger_id) {
          passengerGender = participant.gender ?? null;
        }
        if (participant.id === ride.driver_id) {
          driverGender = participant.gender ?? null;
        }
      }
    }
    if (
      !isLivePhotoRequiredForParticipants({
        ride,
        passengerGender,
        driverGender,
      })
    ) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Live photo verification is only required when the passenger or driver is female.",
        400
      );
    }

    const { data: existing, error: existingError } = await serviceClient
      .schema("public")
      .from("ride_photo_verifications")
      .select("ride_id, mismatch_blocked, passenger_photo_path, driver_photo_path")
      .eq("ride_id", rideId)
      .maybeSingle();

    if (existingError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Verification status could not be checked.",
        500,
        existingError
      );
    }
    if (existing?.mismatch_blocked) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This ride is already blocked due to an identity mismatch report.",
        409
      );
    }

    const extension = MIME_EXTENSIONS[file.type];
    const storagePath = `${rideId}/${uploaderRole}/${randomUUID()}.${extension}`;

    let uploadResult;
    try {
      uploadResult = await uploadPrivateLivePhoto(storagePath, file, file.type);
    } catch (storageError) {
      const failure = describeLivePhotoStorageError(
        storageError,
        "Live photo storage is unavailable."
      );
      throw new ApiError(
        "INTERNAL_ERROR",
        failure.message,
        failure.status === 500 ? 503 : failure.status,
        storageError
      );
    }

    if (uploadResult.error) {
      const failure = describeLivePhotoStorageError(
        uploadResult.error,
        "Your live photo could not be uploaded."
      );
      throw new ApiError(
        failure.status === 400 ? "INVALID_REQUEST" : "INTERNAL_ERROR",
        failure.message,
        failure.status,
        uploadResult.error
      );
    }

    const now = new Date().toISOString();
    // Re-uploading a photo resets the other party's prior confirmation so they must verify the new photo.
    const upsertPayload: Record<string, string | boolean | null> =
      uploaderRole === "passenger"
        ? {
            ride_id: rideId,
            required_for_ride: true,
            passenger_photo_path: storagePath,
            driver_confirmed: false,
            driver_decision: null,
            driver_confirmed_at: null,
            updated_at: now,
          }
        : {
            ride_id: rideId,
            required_for_ride: true,
            driver_photo_path: storagePath,
            passenger_confirmed: false,
            passenger_decision: null,
            passenger_confirmed_at: null,
            updated_at: now,
          };

    const { data: savedRow, error: saveError } = await serviceClient
      .schema("public")
      .from("ride_photo_verifications")
      .upsert(upsertPayload, { onConflict: "ride_id" })
      .select(
        "ride_id, required_for_ride, passenger_photo_path, driver_photo_path, passenger_confirmed, driver_confirmed, passenger_decision, driver_decision, passenger_confirmed_at, driver_confirmed_at, mismatch_blocked, mismatch_reported_role, mismatch_reason, mismatch_reported_at"
      )
      .single();

    if (saveError || !savedRow) {
      await removePrivateLivePhoto(storagePath).catch(() => {});
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your live photo record could not be saved.",
        500,
        saveError
      );
    }

    const previousPath =
      uploaderRole === "passenger"
        ? existing?.passenger_photo_path
        : existing?.driver_photo_path;
    if (previousPath && previousPath !== storagePath) {
      await removePrivateLivePhoto(previousPath).catch(() => {});
    }

    const peerUserId =
      uploaderRole === "passenger" ? ride.driver_id : ride.passenger_id;
    if (peerUserId) {
      await serviceClient
        .schema("public")
        .from("user_notifications")
        .insert({
          user_id: peerUserId,
          ride_id: rideId,
          type: "live_photo_uploaded",
          title: "Live Photo Ready for Review",
          message:
            uploaderRole === "passenger"
              ? "Your passenger uploaded a live verification photo. Review and approve or disapprove it before starting the ride."
              : "Your driver uploaded a live verification photo. Review and approve or disapprove it before starting the ride.",
        });
    }

    const verification = await buildVerificationState(
      rideId,
      true,
      savedRow as VerificationRow
    );
    return apiPrivateSuccess({ verification }, 201);
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/photo-verification");
  }
}
