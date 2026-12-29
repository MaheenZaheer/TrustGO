import { requireAuthenticatedUser } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireAuthenticatedUser(request);
    const { data, error } = await supabase
      .schema("public")
      .from("user_notifications")
      .select("id, ride_id, type, title, message, is_read, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Notifications could not be loaded.",
        500,
        error
      );
    }

    return apiPrivateSuccess({ notifications: data ?? [] });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/notifications");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, user } = await requireAuthenticatedUser(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Invalid notification update.", 400);
    }

    if (body.markAllRead === true) {
      const { error } = await supabase
        .schema("public")
        .from("user_notifications")
        .update({ is_read: true })
        .eq("user_id", user.id)
        .eq("is_read", false);
      if (error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Notifications could not be updated.",
          500,
          error
        );
      }
      return apiPrivateSuccess({ updatedAll: true });
    }

    const notificationId = requireUuid(body.notificationId, "notification ID");
    const { data, error } = await supabase
      .schema("public")
      .from("user_notifications")
      .update({ is_read: true })
      .eq("id", notificationId)
      .eq("user_id", user.id)
      .select("id, is_read")
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Notification could not be updated.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError("INVALID_REQUEST", "Notification not found.", 404);
    }

    return apiPrivateSuccess({ notification: data });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/notifications");
  }
}
