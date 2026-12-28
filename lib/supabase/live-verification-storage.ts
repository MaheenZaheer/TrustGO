import "server-only";

import { createClient } from "@supabase/supabase-js";
import {
  LIVE_PHOTO_BUCKET,
  LIVE_PHOTO_SIGNED_URL_SECONDS,
} from "@/lib/live-photo-verification";

export type LivePhotoStorageFailure = {
  status: number;
  message: string;
};

function assertValidLivePhotoPath(path: string) {
  if (
    !path ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path
      .split("/")
      .some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error("Invalid private live photo storage path.");
  }
}

export function describeLivePhotoStorageError(
  error: unknown,
  fallbackMessage: string
): LivePhotoStorageFailure {
  const record =
    typeof error === "object" && error !== null
      ? (error as {
          message?: unknown;
          statusCode?: unknown;
          status?: unknown;
          error?: unknown;
        })
      : null;
  const rawMessage = [
    error instanceof Error ? error.message : null,
    typeof record?.message === "string" ? record.message : null,
    typeof record?.error === "string" ? record.error : null,
  ]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .toLowerCase();
  const statusCode = Number(record?.statusCode ?? record?.status);

  if (
    rawMessage.includes("missing required server environment") ||
    rawMessage.includes("not configured on the server")
  ) {
    return {
      status: 503,
      message:
        "Private live photo storage is not configured on the server. Ensure SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL are set.",
    };
  }

  if (rawMessage.includes("bucket not found") || statusCode === 404) {
    return {
      status: 503,
      message: `Private live photo bucket "${LIVE_PHOTO_BUCKET}" is missing. Apply migration 016_live_photo_identity_verification.sql in Supabase.`,
    };
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    rawMessage.includes("invalid api key") ||
    rawMessage.includes("jwt") ||
    rawMessage.includes("signature verification failed") ||
    rawMessage.includes("row-level security")
  ) {
    return {
      status: 503,
      message:
        "Private live photo storage authentication failed. Verify SUPABASE_SERVICE_ROLE_KEY on the server.",
    };
  }

  if (
    rawMessage.includes("maximum allowed size") ||
    rawMessage.includes("payload too large") ||
    statusCode === 413
  ) {
    return {
      status: 400,
      message: "Each live verification photo must be smaller than 5 MB.",
    };
  }

  if (rawMessage.includes("mime type") || rawMessage.includes("not supported")) {
    return {
      status: 400,
      message: "Only JPEG, PNG, and WebP photos are supported.",
    };
  }

  return { status: 500, message: fallbackMessage };
}

function createLivePhotoStorageClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Private live photo storage is not configured on the server. Missing required server environment variable(s)."
    );
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export async function uploadPrivateLivePhoto(
  path: string,
  file: File,
  contentType: string
) {
  assertValidLivePhotoPath(path);
  return createLivePhotoStorageClient()
    .storage.from(LIVE_PHOTO_BUCKET)
    .upload(path, file, {
      cacheControl: "60",
      contentType,
      upsert: false,
    });
}

export async function removePrivateLivePhoto(path: string) {
  assertValidLivePhotoPath(path);
  return createLivePhotoStorageClient()
    .storage.from(LIVE_PHOTO_BUCKET)
    .remove([path]);
}

export async function createPrivateLivePhotoSignedUrl(path: string) {
  assertValidLivePhotoPath(path);
  return createLivePhotoStorageClient()
    .storage.from(LIVE_PHOTO_BUCKET)
    .createSignedUrl(path, LIVE_PHOTO_SIGNED_URL_SECONDS);
}
