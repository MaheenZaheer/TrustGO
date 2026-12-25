import type { User } from "@supabase/supabase-js";
import { createBearerClient, createClient } from "@/lib/supabase/server";
import { ApiError } from "./response";
import { connection } from "next/server";

type AuthSupabaseClient =
  | Awaited<ReturnType<typeof createClient>>
  | ReturnType<typeof createBearerClient>;

type AuthenticatedUser = {
  supabase: AuthSupabaseClient;
  user: User;
};

export type AuthenticatedProfile = {
  id: string;
  role: string;
  is_active: boolean;
};

export type AuthorizedUser = AuthenticatedUser & {
  profile: AuthenticatedProfile;
};

export async function getAuthenticatedUser(
  request?: Request
): Promise<AuthenticatedUser | null> {
  await connection();
  const authorization = request?.headers.get("authorization");
  let supabase: AuthSupabaseClient;
  let user: User | null;
  let authError: { message: string } | null;

  if (authorization !== null && authorization !== undefined) {
    const bearerMatch = /^Bearer ([^\s]+)$/i.exec(authorization.trim());
    if (!bearerMatch) {
      throw new ApiError(
        "AUTH_REQUIRED",
        "The Authorization header must contain a valid Bearer token.",
        401
      );
    }

    const accessToken = bearerMatch[1];
    supabase = createBearerClient(accessToken);
    const result = await supabase.auth.getUser(accessToken);
    user = result.data.user;
    authError = result.error;
  } else {
    supabase = await createClient();
    const result = await supabase.auth.getUser();
    user = result.data.user;
    authError = result.error;
  }

  if (authError) {
    throw new ApiError(
      "AUTH_REQUIRED",
      "Your authentication is invalid or has expired. Please sign in again.",
      401
    );
  }

  return user ? { supabase, user } : null;
}

export async function requireAuthenticatedUser(
  request?: Request
): Promise<AuthorizedUser> {
  const authenticated = await getAuthenticatedUser(request);
  if (!authenticated) {
    throw new ApiError("AUTH_REQUIRED", "Please sign in to continue.", 401);
  }

  const { data: profile, error } = await authenticated.supabase
    .schema("public")
    .from("users")
    .select("id, role, is_active")
    .eq("id", authenticated.user.id)
    .maybeSingle();

  if (error) {
    throw new ApiError(
      "INTERNAL_ERROR",
      "Your TrustGO account could not be verified.",
      500,
      error
    );
  }
  if (!profile) {
    throw new ApiError(
      "PROFILE_REQUIRED",
      "Your TrustGO user profile is missing and needs attention. Please contact support.",
      403
    );
  }
  if (profile.is_active !== true) {
    throw new ApiError(
      "ACCOUNT_INACTIVE",
      "Your account is currently inactive.",
      403
    );
  }

  return { ...authenticated, profile };
}

export async function requireRole(
  role: "passenger" | "driver" | "admin",
  request?: Request
): Promise<AuthorizedUser> {
  const authorized = await requireAuthenticatedUser(request);
  if (authorized.profile.role !== role) {
    const code =
      role === "passenger"
        ? "PASSENGER_REQUIRED"
        : role === "driver"
          ? "DRIVER_REQUIRED"
          : "ADMIN_REQUIRED";
    const messages = {
      passenger: "Only passenger accounts can use this service.",
      driver: "This service is only available to driver accounts.",
      admin: "Administrator access is required.",
    } as const;

    throw new ApiError(code, messages[role], 403);
  }

  return authorized;
}

export function requirePassenger(request?: Request) {
  return requireRole("passenger", request);
}

export function requireDriver(request?: Request) {
  return requireRole("driver", request);
}

export function requireAdmin(request?: Request) {
  return requireRole("admin", request);
}
