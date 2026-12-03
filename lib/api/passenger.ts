import { createClient } from "@/lib/supabase/server";
import { ApiError } from "./response";

export async function requirePassenger() {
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
    throw new ApiError(
      "AUTH_REQUIRED",
      "Please sign in to continue.",
      401
    );
  }

  const { data: profile, error: profileError } = await supabase
    .from("users")
    .select("id, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    throw new ApiError(
      "INTERNAL_ERROR",
      "Your passenger account could not be verified.",
      500,
      profileError
    );
  }

  let passengerProfile = profile;
  if (!passengerProfile) {
    if (user.user_metadata?.role === "driver") {
      throw new ApiError(
        "PASSENGER_REQUIRED",
        "Only passenger accounts can use this service.",
        403
      );
    }

    const metadata = user.user_metadata ?? {};
    const { data: createdProfile, error: createError } = await supabase
      .from("users")
      .insert({
        id: user.id,
        email: user.email ?? "",
        full_name:
          typeof metadata.full_name === "string" && metadata.full_name.trim()
            ? metadata.full_name.trim()
            : user.email?.split("@")[0] ?? "TrustGO User",
        phone: typeof metadata.phone === "string" ? metadata.phone.trim() : "",
        role: "passenger",
        is_active: true,
      })
      .select("id, role, is_active")
      .single();

    if (createError || !createdProfile) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your passenger account could not be verified.",
        500,
        createError
      );
    }
    passengerProfile = createdProfile;
  }

  if (passengerProfile.role !== "passenger") {
    throw new ApiError(
      "PASSENGER_REQUIRED",
      "Only passenger accounts can use this service.",
      403
    );
  }
  if (!passengerProfile.is_active) {
    throw new ApiError(
      "PASSENGER_REQUIRED",
      "Your account is currently inactive.",
      403
    );
  }

  return { supabase, user };
}
