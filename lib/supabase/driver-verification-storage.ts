import "server-only";

import { createClient } from "@supabase/supabase-js";
import {
  DRIVER_DOCUMENT_BUCKET,
  DRIVER_DOCUMENT_SIGNED_URL_SECONDS,
} from "@/lib/driver-verification";

export type DriverDocumentStorageFailure = {
  status: number;
  message: string;
};

function getMissingStorageEnvVars(): string[] {
  const missing: string[] = [];
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) {
    missing.push("NEXT_PUBLIC_SUPABASE_URL");
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    missing.push("SUPABASE_SERVICE_ROLE_KEY");
  }
  return missing;
}

function assertValidStoragePath(path: string) {
  if (
    !path ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error("Invalid private driver document storage path.");
  }
}

export function describeDriverDocumentStorageError(
  error: unknown,
  fallbackMessage: string
): DriverDocumentStorageFailure {
  const record =
    typeof error === "object" && error !== null
      ? (error as { message?: unknown; statusCode?: unknown; status?: unknown; error?: unknown })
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
        "Private document storage is not configured on the server. Ensure SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL are set.",
    };
  }

  if (rawMessage.includes("bucket not found") || statusCode === 404) {
    return {
      status: 503,
      message: `Private document bucket "${DRIVER_DOCUMENT_BUCKET}" is missing or not configured. Apply migration 008_driver_verification_workflow.sql in Supabase.`,
    };
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    rawMessage.includes("invalid api key") ||
    rawMessage.includes("invalid compact jws") ||
    rawMessage.includes("jwt") ||
    rawMessage.includes("signature verification failed") ||
    rawMessage.includes("row-level security")
  ) {
    return {
      status: 503,
      message:
        "Private document storage authentication failed. Verify SUPABASE_SERVICE_ROLE_KEY on the server.",
    };
  }

  if (rawMessage.includes("mime type") || rawMessage.includes("is not supported")) {
    return {
      status: 400,
      message:
        "This file type is not allowed by the private driver verification bucket.",
    };
  }

  if (rawMessage.includes("maximum allowed size") || rawMessage.includes("payload too large") || statusCode === 413) {
    return {
      status: 400,
      message: "Each document must be smaller than 10 MB.",
    };
  }

  return { status: 500, message: fallbackMessage };
}

function createStorageAdminClient() {
  const missing = getMissingStorageEnvVars();
  if (missing.length > 0) {
    throw new Error(
      `Private driver document storage is not configured on the server. Missing required server environment variable(s): ${missing.join(", ")}.`
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export async function uploadPrivateDriverDocument(
  path: string,
  file: File,
  contentType: string
) {
  assertValidStoragePath(path);
  return createStorageAdminClient()
    .storage.from(DRIVER_DOCUMENT_BUCKET)
    .upload(path, file, {
      cacheControl: "60",
      contentType,
      upsert: false,
    });
}

export async function removePrivateDriverDocument(path: string) {
  assertValidStoragePath(path);
  return createStorageAdminClient()
    .storage.from(DRIVER_DOCUMENT_BUCKET)
    .remove([path]);
}

export async function createPrivateDriverDocumentSignedUrl(
  path: string,
  download = false
) {
  assertValidStoragePath(path);
  return createStorageAdminClient()
    .storage.from(DRIVER_DOCUMENT_BUCKET)
    .createSignedUrl(path, DRIVER_DOCUMENT_SIGNED_URL_SECONDS, {
      ...(download ? { download: true } : {}),
    });
}
