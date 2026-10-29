
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const requestedNext = url.searchParams.get("next");

  // Only allow safe, internal application paths.
  const safeNext =
    requestedNext &&
    requestedNext.startsWith("/") &&
    !requestedNext.startsWith("//")
      ? requestedNext
      : type === "recovery"
        ? "/reset-password"
        : "/login";

  const cookieStore = await cookies();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    console.error("Supabase URL or publishable key is missing.");

    return NextResponse.redirect(
      new URL("/login?error=configuration", url.origin)
    );
  }

  const supabase = createServerClient(
    supabaseUrl,
    supabaseKey,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        },
      },
    }
  );

  let error;

  if (code) {
    ({ error } = await supabase.auth.exchangeCodeForSession(code));
  } else if (tokenHash && type) {
    const allowedTypes = [
      "signup",
      "recovery",
      "invite",
      "magiclink",
      "email",
      "email_change",
    ] as const;

    if (!allowedTypes.includes(type as (typeof allowedTypes)[number])) {
      return NextResponse.redirect(
        new URL("/login?error=invalid_auth_type", url.origin)
      );
    }

    ({ error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as (typeof allowedTypes)[number],
    }));
  } else {
    return NextResponse.redirect(
      new URL("/login?error=auth_callback_failed", url.origin)
    );
  }

  if (error) {
    console.error("Supabase auth callback failed:", error.message);

    return NextResponse.redirect(
      new URL("/login?error=auth_callback_failed", url.origin)
    );
  }

  return NextResponse.redirect(new URL(safeNext, url.origin));
}
