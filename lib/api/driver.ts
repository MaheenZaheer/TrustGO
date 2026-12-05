import { createClient } from "@/lib/supabase/server";
import { ApiError } from "./response";

export async function requireDriver() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (process.env.NODE_ENV === "development") {
    console.info("[driver-auth] authenticated user lookup", {
      sessionExists: Boolean(user),
      authenticatedUserId: user?.id ?? null,
      errorCode: authError?.code ?? null,
      errorMessage: authError?.message ?? null,
    });
  }

  if (authError) {
    throw new ApiError(
      "AUTH_REQUIRED",
      "Please sign in again to continue.",
      401,
      authError
    );
  }
  if (!user) {
    throw new ApiError("AUTH_REQUIRED", "Please sign in to continue.", 401);
  }

  const { data: profile, error: profileError } = await supabase
    .schema("public")
    .from("users")
    .select("id, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (process.env.NODE_ENV === "development") {
    console.info("[driver-auth] authorization profile lookup", {
      success: !profileError && Boolean(profile),
      authenticatedUserId: user.id,
      profileId: profile?.id ?? null,
      role: profile?.role ?? null,
      isActive: profile?.is_active ?? null,
      errorCode: profileError?.code ?? null,
      errorMessage: profileError?.message ?? null,
    });
  }

  if (profileError) {
    throw new ApiError(
      "INTERNAL_ERROR",
      "Your driver account could not be verified.",
      500,
      profileError
    );
  }
  if (!profile) {
    throw new ApiError(
      "DRIVER_REQUIRED",
      "Your TrustGO user profile is missing and needs attention. Please contact support to restore driver access.",
      403
    );
  }
  if (profile.role !== "driver") {
    throw new ApiError(
      "DRIVER_REQUIRED",
      "This dashboard is only available to accounts with the driver role.",
      403
    );
  }
  if (!profile.is_active) {
    throw new ApiError(
      "DRIVER_REQUIRED",
      "Your driver account is currently inactive.",
      403
    );
  }

  return { supabase, user };
}
