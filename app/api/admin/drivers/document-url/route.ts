import { requireAdmin } from "@/lib/api/auth";
import {
  createPrivateDriverDocumentSignedUrl,
  describeDriverDocumentStorageError,
} from "@/lib/supabase/driver-verification-storage";
import { DRIVER_DOCUMENT_SIGNED_URL_SECONDS } from "@/lib/driver-verification";
import { requireUuid } from "@/lib/api/validation";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAdmin(request);
    const documentId = requireUuid(
      new URL(request.url).searchParams.get("documentId"),
      "document ID"
    );
    const download = new URL(request.url).searchParams.get("download") === "1";
    const { data: document, error } = await supabase
      .schema("public")
      .from("driver_verification_documents")
      .select("id, storage_path")
      .eq("id", documentId)
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "The document could not be opened.",
        500,
        error
      );
    }
    if (!document) {
      throw new ApiError(
        "INVALID_REQUEST",
        "The requested document was not found.",
        404
      );
    }

    let signedResult;
    try {
      signedResult = await createPrivateDriverDocumentSignedUrl(
        document.storage_path,
        download
      );
    } catch (storageError) {
      const failure = describeDriverDocumentStorageError(
        storageError,
        "Private document viewing is unavailable."
      );
      throw new ApiError(
        "INTERNAL_ERROR",
        failure.message,
        failure.status === 500 ? 503 : failure.status,
        storageError
      );
    }
    if (signedResult.error || !signedResult.data) {
      const failure = describeDriverDocumentStorageError(
        signedResult.error,
        "The document could not be opened."
      );
      throw new ApiError(
        "INTERNAL_ERROR",
        failure.message,
        failure.status,
        signedResult.error
      );
    }

    return apiPrivateSuccess({
      signedUrl: signedResult.data.signedUrl,
      expiresInSeconds: DRIVER_DOCUMENT_SIGNED_URL_SECONDS,
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/drivers/document-url");
  }
}
