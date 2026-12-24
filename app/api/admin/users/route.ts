import { requireAdmin } from "@/lib/api/auth";
import { apiErrorResponse, ApiError, apiSuccess } from "@/lib/api/response";

const USER_COLUMNS = "id, full_name, email, role, is_active";
const USER_ROLES = ["passenger", "driver", "admin"] as const;

function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireAdmin(request);
    const params = new URL(request.url).searchParams;
    const role = params.get("role") ?? "all";
    const activeParam = params.get("active") ?? "all";
    const search = (params.get("q") ?? "").trim().slice(0, 100);

    if (
      role !== "all" &&
      !USER_ROLES.includes(role as (typeof USER_ROLES)[number])
    ) {
      throw new ApiError("INVALID_REQUEST", "Invalid role filter.", 400);
    }
    if (activeParam !== "all" && activeParam !== "true" && activeParam !== "false") {
      throw new ApiError("INVALID_REQUEST", "Invalid account status filter.", 400);
    }

    const createQuery = () => {
      let query = supabase
        .schema("public")
        .from("users")
        .select(USER_COLUMNS)
        .order("full_name", { ascending: true })
        .limit(250);
      if (role !== "all") query = query.eq("role", role);
      if (activeParam !== "all") {
        query = query.eq("is_active", activeParam === "true");
      }
      return query;
    };

    let users;
    if (search) {
      const pattern = `%${escapeLikePattern(search)}%`;
      const [byName, byEmail] = await Promise.all([
        createQuery().ilike("full_name", pattern),
        createQuery().ilike("email", pattern),
      ]);
      if (byName.error || byEmail.error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Users could not be loaded.",
          500,
          byName.error ?? byEmail.error
        );
      }
      const matchedUsers = new Map(
        [...(byName.data ?? []), ...(byEmail.data ?? [])]
          .filter(
            (profile) =>
              profile.full_name?.toLocaleLowerCase().includes(search.toLocaleLowerCase()) ||
              profile.email?.toLocaleLowerCase().includes(search.toLocaleLowerCase())
          )
          .map((profile) => [profile.id, profile])
      );
      users = [...matchedUsers.values()].sort((first, second) =>
        (first.full_name ?? "").localeCompare(second.full_name ?? "")
      );
    } else {
      const result = await createQuery();
      if (result.error) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Users could not be loaded.",
          500,
          result.error
        );
      }
      users = result.data ?? [];
    }

    return apiSuccess({ users, currentAdminId: user.id });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/users");
  }
}
