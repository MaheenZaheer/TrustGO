import { requireAuthenticatedUser } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { isRecord, requireUuid } from "@/lib/api/validation";
import {
  isLivePhotoRequiredForParticipants,
  type LivePhotoDecision,
} from "@/lib/live-photo-verification";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireAuthenticatedUser(request);
    enforceRateLimit({
      key: "rides:photo:decision",
      identifier: user.id,
      maxRequests: 15,
      windowMs: 60_000,
    });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError(
        "INVALID_REQUEST",
        "A valid verification decision is required.",
        400
      );
    }

    const rideId = requireUuid(body.rideId, "booking");
    const decision = body.decision;
    if (decision !== "approved" && decision !== "disapproved") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Choose approved or disapproved.",
        400
      );
    }
    const rawReason =
      typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";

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
        "Identity review is only available while the ride is accepted and not yet started.",
        409
      );
    }
    const reviewerRole: "passenger" | "driver" =
      ride.passenger_id === user.id ? "passenger" : "driver";
    const targetRole: "passenger" | "driver" =
      reviewerRole === "passenger" ? "driver" : "passenger";
    const targetUserId =
      reviewerRole === "passenger" ? ride.driver_id : ride.passenger_id;

    if (!targetUserId) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "No driver is assigned to this ride yet.",
        409
      );
    }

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

    const { data: row, error: lookupError } = await serviceClient
      .schema("public")
      .from("ride_photo_verifications")
      .select(
        "ride_id, passenger_photo_path, driver_photo_path, passenger_confirmed, driver_confirmed, mismatch_blocked"
      )
      .eq("ride_id", rideId)
      .maybeSingle();

    if (lookupError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Verification status could not be loaded.",
        500,
        lookupError
      );
    }
    if (!row) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "No live verification photos have been uploaded for this ride yet.",
        409
      );
    }
    if (row.mismatch_blocked) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "This ride has already been blocked for an identity mismatch report.",
        409
      );
    }

    const peerPhotoPath =
      reviewerRole === "passenger"
        ? row.driver_photo_path
        : row.passenger_photo_path;
    if (!peerPhotoPath) {
      throw new ApiError(
        "BOOKING_CONFLICT",
        `Wait for the ${targetRole} to upload their live photo before reviewing.`,
        409
      );
    }

    const now = new Date().toISOString();
    const typedDecision = decision as LivePhotoDecision;

    if (typedDecision === "approved") {
      const approvePayload =
        reviewerRole === "passenger"
          ? {
              passenger_confirmed: true,
              passenger_decision: "approved",
              passenger_confirmed_at: now,
              updated_at: now,
            }
          : {
              driver_confirmed: true,
              driver_decision: "approved",
              driver_confirmed_at: now,
              updated_at: now,
            };

      const { data: updated, error: updateError } = await serviceClient
        .schema("public")
        .from("ride_photo_verifications")
        .update(approvePayload)
        .eq("ride_id", rideId)
        .eq("mismatch_blocked", false)
        .select(
          "ride_id, required_for_ride, passenger_confirmed, driver_confirmed, passenger_decision, driver_decision, passenger_confirmed_at, driver_confirmed_at, mismatch_blocked"
        )
        .maybeSingle();

      if (updateError || !updated) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your approval could not be saved.",
          500,
          updateError
        );
      }

      const bothApproved =
        updated.passenger_confirmed === true &&
        updated.driver_confirmed === true;

      if (bothApproved) {
        await serviceClient
          .schema("public")
          .from("notifications")
          .insert([
            {
              user_id: ride.passenger_id,
              ride_id: rideId,
              type: "live_photo_verified",
              title: "Identity Verification Complete",
              message:
                "Both photos were approved. Share your 4-digit Ride PIN with your driver to start the journey.",
            },
            {
              user_id: ride.driver_id,
              ride_id: rideId,
              type: "live_photo_verified",
              title: "Identity Verification Complete",
              message:
                "Both photos were approved. Enter the passenger's 4-digit Ride PIN to start the ride.",
            },
          ]);
      }

      return apiPrivateSuccess({
        decision: "approved",
        bothApproved,
        fraudReported: false,
        rideCancelled: false,
        verification: updated,
      });
    }

    // Disapproved: block ride start, cancel ride, and send fraud report to all active admins.
    const reason =
      rawReason ||
      `Reported by ${reviewerRole}: ${targetRole} did not meet the female identity verification requirement.`;

    const disapprovePayload = {
      ...(reviewerRole === "passenger"
        ? {
            passenger_confirmed: false,
            passenger_decision: "disapproved",
            passenger_confirmed_at: now,
          }
        : {
            driver_confirmed: false,
            driver_decision: "disapproved",
            driver_confirmed_at: now,
          }),
      mismatch_blocked: true,
      mismatch_reported_by: user.id,
      mismatch_reported_role: reviewerRole,
      mismatch_target_user_id: targetUserId,
      mismatch_reason: reason,
      mismatch_reported_at: now,
      updated_at: now,
    };

    const { data: blockedRow, error: blockError } = await serviceClient
      .schema("public")
      .from("ride_photo_verifications")
      .update(disapprovePayload)
      .eq("ride_id", rideId)
      .eq("mismatch_blocked", false)
      .select(
        "ride_id, required_for_ride, passenger_confirmed, driver_confirmed, passenger_decision, driver_decision, mismatch_blocked, mismatch_reported_role, mismatch_reason, mismatch_reported_at"
      )
      .maybeSingle();

    if (blockError || !blockedRow) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your fraud report could not be saved. Please cancel the ride and contact TrustGO support.",
        500,
        blockError
      );
    }

    // Cancel the ride so neither participant can start it.
    const { error: cancelError } = await serviceClient
      .schema("public")
      .from("rides")
      .update({
        status: "cancelled",
        cancelled_at: now,
        cancellation_reason: `Cancelled: ${reviewerRole} disapproved live photo (${targetRole} identity fraud report)`,
      })
      .eq("id", rideId)
      .eq("status", "accepted");

    if (cancelError) {
      console.error(
        "[POST /api/rides/photo-verification/decision] ride cancel failed:",
        cancelError
      );
    }

    const { data: admins, error: adminLookupError } = await serviceClient
      .schema("public")
      .from("users")
      .select("id")
      .eq("role", "admin")
      .eq("is_active", true);

    const adminNotifications = (!adminLookupError ? admins ?? [] : []).map(
      ({ id }) => ({
        user_id: id,
        ride_id: rideId,
        type: "identity_fraud_report",
        title: `Fraud Report: ${targetRole === "driver" ? "Driver" : "Passenger"} Identity Disapproved`,
        message: `Ride ${rideId}: the ${reviewerRole} disapproved the ${targetRole}'s live verification photo and reported potential fraud. Reason: ${reason}. Review and deactivate account in Admin → Safety & SOS.`,
      })
    );

    const notificationRows = [
      ...adminNotifications,
      {
        user_id: targetUserId,
        ride_id: rideId,
        type: "live_photo_disapproved",
        title: "Ride Cancelled — Verification Failed",
        message:
          "Your ride was cancelled because the live identity photo verification was disapproved. This incident has been reported to TrustGO administrators.",
      },
    ];

    const { error: notifError } = await serviceClient
      .schema("public")
      .from("notifications")
      .insert(notificationRows);

    if (notifError) {
      console.error(
        "[POST /api/rides/photo-verification/decision] notification insert failed:",
        notifError
      );
    }

    // Attempt to record a critical safety_alerts row with JSONB details.
    const { error: alertError } = await serviceClient
      .schema("public")
      .from("safety_alerts")
      .insert({
        ride_id: rideId,
        user_id: user.id,
        alert_type: "identity_fraud_report",
        severity: "critical",
        details: {
          message: `Fraud report: ${reviewerRole} disapproved ${targetRole}'s live photo. ${reason}`,
          reportedByRole: reviewerRole,
          targetRole,
          targetUserId,
          reason,
        },
      });

    if (alertError) {
      console.error(
        "[POST /api/rides/photo-verification/decision] safety_alert insert skipped:",
        alertError
      );
    }

    return apiPrivateSuccess({
      decision: "disapproved",
      bothApproved: false,
      fraudReported: true,
      rideCancelled: !cancelError,
      adminsNotified: adminNotifications.length,
      verification: blockedRow,
    });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/rides/photo-verification/decision");
  }
}
