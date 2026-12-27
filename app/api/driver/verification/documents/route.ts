import { randomUUID } from "node:crypto";
import { requireDriver } from "@/lib/api/driver";
import {
  DRIVER_DOCUMENT_BUCKET,
  DRIVER_DOCUMENT_MAX_SIZE,
  DRIVER_DOCUMENT_SIGNED_URL_SECONDS,
  isDriverDocumentType,
  type DriverDocumentType,
} from "@/lib/driver-verification";
import {
  createPrivateDriverDocumentSignedUrl,
  describeDriverDocumentStorageError,
  removePrivateDriverDocument,
  uploadPrivateDriverDocument,
} from "@/lib/supabase/driver-verification-storage";
import {
  apiErrorResponse,
  ApiError,
  apiPrivateSuccess,
} from "@/lib/api/response";
import { requireUuid } from "@/lib/api/validation";

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const IMAGE_DOCUMENT_TYPES = new Set<DriverDocumentType>([
  "vehicle_photo",
  "profile_photo",
  "live_selfie",
]);

async function matchesFileSignature(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (file.type === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (file.type === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (file.type === "image/webp") {
    return (
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
    );
  }
  if (file.type === "application/pdf") {
    return String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
  }
  return false;
}

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new ApiError("INVALID_REQUEST", "A valid document upload is required.", 400);
    }

    const rawDocumentType = formData.get("documentType");
    const rawVehicleId = formData.get("vehicleId");
    const file = formData.get("file");
    if (
      typeof rawDocumentType !== "string" ||
      !isDriverDocumentType(rawDocumentType) ||
      typeof rawVehicleId !== "string" ||
      !(file instanceof File)
    ) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Choose a supported document, vehicle, and file.",
        400
      );
    }
    const vehicleId = requireUuid(rawVehicleId, "vehicle ID");

    if (file.size < 1 || file.size > DRIVER_DOCUMENT_MAX_SIZE) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Each document must be smaller than 10 MB.",
        400
      );
    }

    const extension = MIME_EXTENSIONS[file.type];
    if (!extension || (IMAGE_DOCUMENT_TYPES.has(rawDocumentType) && file.type === "application/pdf")) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Use a supported image format, or PDF for identity and registration documents.",
        400
      );
    }
    if (!(await matchesFileSignature(file))) {
      throw new ApiError(
        "INVALID_REQUEST",
        "The file contents do not match the selected file type.",
        400
      );
    }

    const { data: vehicle, error: vehicleError } = await supabase
      .schema("public")
      .from("vehicles")
      .select("id")
      .eq("id", vehicleId)
      .eq("driver_id", user.id)
      .maybeSingle();
    if (vehicleError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your vehicle could not be verified.",
        500,
        vehicleError
      );
    }
    if (!vehicle) {
      throw new ApiError("VEHICLE_NOT_FOUND", "Select one of your vehicles.", 404);
    }

    const { data: activeApplication, error: pendingError } = await supabase
      .schema("public")
      .from("driver_verification_applications")
      .select("id, vehicle_id, status")
      .eq("driver_id", user.id)
      .in("status", ["draft", "pending"])
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (pendingError) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Your current application could not be loaded.",
        500,
        pendingError
      );
    }

    if (activeApplication?.status === "pending") {
      throw new ApiError(
        "BOOKING_CONFLICT",
        "Your application is already submitted for administrator review. You can replace documents after a decision.",
        409
      );
    }
    let applicationId = activeApplication?.id;
    if (activeApplication && activeApplication.vehicle_id !== vehicleId) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Finish or receive a decision on your application before choosing another vehicle.",
        409
      );
    }

    if (!activeApplication) {
      const { data: approvedApplication, error: approvedError } = await supabase
        .schema("public")
        .from("driver_verification_applications")
        .select("id")
        .eq("driver_id", user.id)
        .eq("status", "approved")
        .maybeSingle();
      if (approvedError) {
        throw new ApiError(
          "INTERNAL_ERROR",
          "Your application history could not be loaded.",
          500,
          approvedError
        );
      }
      if (approvedApplication) {
        throw new ApiError(
          "INVALID_REQUEST",
          "Your application is already approved. Contact TrustGO support if your vehicle details changed.",
          409
        );
      }

      const { data: createdApplication, error: createError } = await supabase
        .schema("public")
        .from("driver_verification_applications")
        .insert({ driver_id: user.id, vehicle_id: vehicleId, status: "draft" })
        .select("id")
        .single();
      if (createError || !createdApplication) {
        throw new ApiError(
          "INVALID_REQUEST",
          "An application could not be started. Refresh the page and try again.",
          409,
          createError
        );
      }
      applicationId = createdApplication.id;
    }

    const storagePath = `${user.id}/${applicationId}/${rawDocumentType}/${randomUUID()}.${extension}`;
    let uploadResult;
    try {
      uploadResult = await uploadPrivateDriverDocument(
        storagePath,
        file,
        file.type
      );
    } catch (storageError) {
      const failure = describeDriverDocumentStorageError(
        storageError,
        "Private document storage is unavailable."
      );
      throw new ApiError(
        "INTERNAL_ERROR",
        failure.message,
        failure.status === 500 ? 503 : failure.status,
        storageError
      );
    }
    if (uploadResult.error) {
      const failure = describeDriverDocumentStorageError(
        uploadResult.error,
        "The document could not be stored securely."
      );
      throw new ApiError(
        failure.status === 400 ? "INVALID_REQUEST" : "INTERNAL_ERROR",
        failure.message,
        failure.status,
        uploadResult.error
      );
    }

    const { data: document, error: documentError } = await supabase
      .schema("public")
      .from("driver_verification_documents")
      .insert({
        application_id: applicationId,
        driver_id: user.id,
        document_type: rawDocumentType,
        storage_path: storagePath,
        content_type: file.type,
        size_bytes: file.size,
      })
      .select("id, document_type, content_type, size_bytes, created_at")
      .single();

    if (documentError || !document) {
      let cleanupError: unknown = null;
      try {
        const cleanupResult = await removePrivateDriverDocument(storagePath);
        cleanupError = cleanupResult.error;
      } catch (error) {
        cleanupError = error;
      }
      throw new ApiError(
        "INTERNAL_ERROR",
        "The document record could not be saved.",
        500,
        { documentError, cleanupError, bucket: DRIVER_DOCUMENT_BUCKET }
      );
    }

    return apiPrivateSuccess({ document }, 201);
  } catch (error) {
    return apiErrorResponse(error, "POST /api/driver/verification/documents");
  }
}

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requireDriver(request);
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
      .eq("driver_id", user.id)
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
    return apiErrorResponse(error, "GET /api/driver/verification/documents");
  }
}
