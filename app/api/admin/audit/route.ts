import { requireAdmin } from "@/lib/api/auth";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    const db = supabase.schema("public");

    const { data: logs, error } = await db
      .from("admin_audit_logs")
      .select("id, admin_id, action, target_type, target_id, details, created_at")
      .order("created_at", { ascending: false })
      .limit(150);

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Admin audit logs could not be loaded.",
        500,
        error
      );
    }

    const adminIds = [
      ...new Set(
        (logs ?? [])
          .map((log) => log.admin_id)
          .filter((id): id is string => typeof id === "string")
      ),
    ];
    let adminNames = new Map<string, string>();
    if (adminIds.length > 0) {
      const { data: admins } = await db
        .from("users")
        .select("id, full_name")
        .in("id", adminIds);
      adminNames = new Map(
        (admins ?? []).map((a) => [a.id, a.full_name ?? "Admin"])
      );
    }

    return apiPrivateSuccess({
      logs: (logs ?? []).map((log) => ({
        ...log,
        adminName: adminNames.get(log.admin_id) ?? "Admin",
      })),
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/audit");
  }
}
