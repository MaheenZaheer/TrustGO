import { createClient } from "@/lib/supabase/server";
import { ApiError } from "./response";

export async function requireDriver() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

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
    .from("users")
    .select("id, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    throw new ApiError(
      "INTERNAL_ERROR",
      "Your driver account could not be verified.",
      500,
      profileError
    );
  }
  if (!profile || profile.role !== "driver") {
    throw new ApiError(
      "DRIVER_REQUIRED",
      "Only driver accounts can perform this action.",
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
