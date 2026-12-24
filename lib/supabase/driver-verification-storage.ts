import "server-only";

import { createClient } from "@supabase/supabase-js";
import {
  DRIVER_DOCUMENT_BUCKET,
  DRIVER_DOCUMENT_SIGNED_URL_SECONDS,
} from "@/lib/driver-verification";

function createStorageAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Private driver document storage is not configured on the server."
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

export async function uploadPrivateDriverDocument(
  path: string,
  file: File,
  contentType: string
) {
  return createStorageAdminClient()
    .storage.from(DRIVER_DOCUMENT_BUCKET)
    .upload(path, file, {
      cacheControl: "60",
      contentType,
      upsert: false,
    });
}

export async function removePrivateDriverDocument(path: string) {
  return createStorageAdminClient()
    .storage.from(DRIVER_DOCUMENT_BUCKET)
    .remove([path]);
}

export async function createPrivateDriverDocumentSignedUrl(path: string) {
  return createStorageAdminClient()
    .storage.from(DRIVER_DOCUMENT_BUCKET)
    .createSignedUrl(path, DRIVER_DOCUMENT_SIGNED_URL_SECONDS, {
      download: true,
    });
}
