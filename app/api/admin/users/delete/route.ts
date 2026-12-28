import { requireAdmin } from "@/lib/api/auth";
import { recordAdminAuditLog } from "@/lib/api/audit";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";
import { createServiceRoleClient } from "@/lib/supabase/server";

async function expectOk(
  result: PromiseLike<{ error: { message?: string } | null }>,
  message: string
) {
  const { error } = await result;
  if (error) {
    throw new ApiError("INTERNAL_ERROR", message, 500, error);
  }
}

async function expectSelect<T>(
  result: PromiseLike<{
    data: T | null;
    error: { message?: string } | null;
  }>,
  message: string
): Promise<T> {
  const { data, error } = await result;
  if (error) {
    throw new ApiError("INTERNAL_ERROR", message, 500, error);
  }
  return (data ?? []) as T;
}

export async function DELETE(request: Request) {
  try {
    const { supabase, user } = await requireAdmin(request);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError(
        "INVALID_REQUEST",
        "A valid fraud account deletion is required.",
        400
      );
    }

    const targetUserId = requireUuid(body.userId, "user ID");
    if (targetUserId === user.id) {
      throw new ApiError(
        "INVALID_REQUEST",
        "You cannot delete your own account.",
        403
      );
    }

    let serviceClient;
    try {
      serviceClient = createServiceRoleClient();
    } catch (configError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Admin account deletion service is not configured.",
        503,
        configError
      );
    }

    const db = serviceClient.schema("public");

    const targetProfile = await expectSelect<{
      id: string;
      full_name: string | null;
      email: string | null;
      role: string | null;
    } | null>(
      db
        .from("users")
        .select("id, full_name, email, role")
        .eq("id", targetUserId)
        .maybeSingle(),
      "The account could not be loaded."
    );
    if (!targetProfile) {
      throw new ApiError(
        "INVALID_REQUEST",
        "The requested user was not found.",
        404
      );
    }
    if (targetProfile.role === "admin") {
      throw new ApiError(
        "INVALID_REQUEST",
        "Admin accounts cannot be deleted with this action.",
        400
      );
    }

    // Only accounts reported as identity fraud targets can be deleted here.
    const fraudReport = await expectSelect<{
      ride_id: string;
      mismatch_reason: string | null;
    } | null>(
      db
        .from("ride_photo_verifications")
        .select("ride_id, mismatch_reason")
        .eq("mismatch_target_user_id", targetUserId)
        .eq("mismatch_blocked", true)
        .limit(1)
        .maybeSingle(),
      "The fraud report could not be loaded."
    );
    if (!fraudReport) {
      throw new ApiError(
        "INVALID_REQUEST",
        "This account is not the target of an identity fraud report.",
        400
      );
    }

    const passengerRides = await expectSelect<Array<{ id: string }>>(
      db.from("rides").select("id").eq("passenger_id", targetUserId),
      "The account rides could not be loaded."
    );
    const rideIds = passengerRides
      .map((ride) => ride.id)
      .filter((id): id is string => typeof id === "string");

    const vehicles = await expectSelect<Array<{ id: string }>>(
      db.from("vehicles").select("id").eq("driver_id", targetUserId),
      "The account vehicles could not be loaded."
    );
    const vehicleIds = vehicles
      .map((vehicle) => vehicle.id)
      .filter((id): id is string => typeof id === "string");

    if (rideIds.length > 0) {
      const rideChildTables = [
        "route_deviation_events",
        "unexpected_stop_events",
        "ride_pin_verifications",
        "ride_status_history",
        "ratings",
        "ride_emergencies",
        "ride_photo_verifications",
        "safety_alerts",
        "sos_incidents",
        "ride_location_points",
        "ride_pins",
        "notifications",
        "ride_driver_rejections",
      ];
      for (const table of rideChildTables) {
        await expectOk(
          db.from(table).delete().in("ride_id", rideIds),
          "The account ride data could not be deleted."
        );
      }
    }

    if (vehicleIds.length > 0) {
      await expectOk(
        db.from("vehicle_verifications").delete().in("vehicle_id", vehicleIds),
        "The account vehicle verification data could not be deleted."
      );
      await expectOk(
        db
          .from("rides")
          .update({ vehicle_id: null })
          .in("vehicle_id", vehicleIds),
        "The account rides could not be detached from its vehicles."
      );
    }

    // Remove rows that reference the user before the auth delete cascades.
    const ownedDeletes: Array<[string, string]> = [
      ["driver_verification_documents", "driver_id"],
      ["driver_verification_applications", "driver_id"],
      ["driver_verifications", "driver_id"],
      ["passenger_verifications", "passenger_id"],
      ["emergency_contacts", "passenger_id"],
      ["trusted_contacts", "user_id"],
      ["notifications", "user_id"],
      ["driver_locations", "driver_id"],
      ["ride_driver_rejections", "driver_id"],
      ["ride_pins", "passenger_id"],
      ["ride_location_points", "recorded_by"],
      ["ratings", "passenger_id"],
      ["ratings", "driver_id"],
      ["ride_emergencies", "passenger_id"],
      ["ride_emergencies", "driver_id"],
      ["ride_status_history", "changed_by"],
      ["sos_incidents", "triggered_by"],
      ["sos_incidents", "user_id"],
      ["safety_alerts", "user_id"],
      ["admin_actions", "target_user_id"],
    ];
    for (const [table, column] of ownedDeletes) {
      await expectOk(
        db.from(table).delete().eq(column, targetUserId),
        "The account app data could not be deleted."
      );
    }

    const clearedReferences: Array<[string, string]> = [
      ["driver_verification_applications", "reviewed_by"],
      ["driver_verifications", "verified_by"],
      ["passenger_verifications", "verified_by"],
      ["vehicle_verifications", "reviewed_by"],
      ["safety_alerts", "acknowledged_by"],
      ["sos_incidents", "acknowledged_by"],
      ["sos_incidents", "resolved_by"],
      ["ride_emergencies", "resolved_by"],
      ["ride_photo_verifications", "mismatch_reported_by"],
      ["ride_photo_verifications", "admin_resolved_by"],
    ];
    for (const [table, column] of clearedReferences) {
      await expectOk(
        db
          .from(table)
          .update({ [column]: null })
          .eq(column, targetUserId),
        "The account references could not be cleared."
      );
    }

    await expectOk(
      db
        .from("rides")
        .update({ driver_id: null })
        .eq("driver_id", targetUserId),
      "The account rides could not be detached."
    );
    await expectOk(
      db.from("vehicles").delete().eq("driver_id", targetUserId),
      "The account vehicles could not be deleted."
    );
    await expectOk(
      db.from("rides").delete().eq("passenger_id", targetUserId),
      "The account rides could not be deleted."
    );

    // Delete the login account with the service role key on the server.
    // This also removes the public.users row and any remaining app data.
    const { error: authDeleteError } =
      await serviceClient.auth.admin.deleteUser(targetUserId);
    if (authDeleteError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The login account could not be deleted.",
        500,
        authDeleteError
      );
    }

    // Keep the audit log entry for the deletion.
    await recordAdminAuditLog(
      supabase,
      user.id,
      "delete_user_fraud",
      "user",
      targetUserId,
      {
        fullName: targetProfile.full_name,
        email: targetProfile.email,
        role: targetProfile.role,
        rideId: fraudReport.ride_id,
        fraudReason: fraudReport.mismatch_reason,
      }
    );

    return apiPrivateSuccess({
      deleted: {
        userId: targetUserId,
        email: targetProfile.email,
        rideId: fraudReport.ride_id,
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "DELETE /api/admin/users/delete");
  }
}
