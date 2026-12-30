import { requirePassenger } from "@/lib/api/passenger";
import { apiErrorResponse, ApiError, apiPrivateSuccess } from "@/lib/api/response";
import { isRecord, requireUuid } from "@/lib/api/validation";

type TrustedContactRow = {
  id: string;
  full_name: string;
  phone: string;
  relationship: string | null;
  created_at: string;
};

// The page uses `name`; the live trusted_contacts table stores it in `full_name`.
function mapTrustedContact(row: TrustedContactRow) {
  return {
    id: row.id,
    name: row.full_name,
    phone: row.phone,
    relationship: row.relationship ?? "",
    created_at: row.created_at,
  };
}

export async function GET(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    const { data, error } = await supabase
      .schema("public")
      .from("trusted_contacts")
      .select("id, full_name, phone, relationship, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Trusted contacts could not be loaded.",
        500,
        error
      );
    }

    return apiPrivateSuccess({
      contacts: ((data ?? []) as TrustedContactRow[]).map(mapTrustedContact),
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/passenger/trusted-contacts");
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Valid contact details are required.", 400);
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const relationship =
      typeof body.relationship === "string" ? body.relationship.trim() : "";

    if (name.length < 1 || name.length > 120) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Contact name must be between 1 and 120 characters.",
        400
      );
    }
    if (phone.length < 5 || phone.length > 30) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Enter a valid phone number (5 to 30 characters).",
        400
      );
    }
    if (relationship.length > 60) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Relationship must be 60 characters or fewer.",
        400
      );
    }

    const { data, error } = await supabase
      .schema("public")
      .from("trusted_contacts")
      .insert({
        user_id: user.id,
        full_name: name,
        phone,
        relationship,
      })
      .select("id, full_name, phone, relationship, created_at")
      .single();

    if (error || !data) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Trusted contact could not be saved.",
        500,
        error
      );
    }

    return apiPrivateSuccess(
      { contact: mapTrustedContact(data as TrustedContactRow) },
      201
    );
  } catch (error) {
    return apiErrorResponse(error, "POST /api/passenger/trusted-contacts");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("INVALID_REQUEST", "Invalid request body.", 400);
    }
    if (!isRecord(body)) {
      throw new ApiError("INVALID_REQUEST", "Valid contact details are required.", 400);
    }

    const contactId = requireUuid(body.id, "contact ID");
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const relationship =
      typeof body.relationship === "string" ? body.relationship.trim() : "";

    if (name.length < 1 || name.length > 120) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Contact name must be between 1 and 120 characters.",
        400
      );
    }
    if (phone.length < 5 || phone.length > 30) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Enter a valid phone number (5 to 30 characters).",
        400
      );
    }
    if (relationship.length > 60) {
      throw new ApiError(
        "INVALID_REQUEST",
        "Relationship must be 60 characters or fewer.",
        400
      );
    }

    const { data, error } = await supabase
      .schema("public")
      .from("trusted_contacts")
      .update({
        full_name: name,
        phone,
        relationship,
      })
      .eq("id", contactId)
      .eq("user_id", user.id)
      .select("id, full_name, phone, relationship, created_at")
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Trusted contact could not be updated.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError("INVALID_REQUEST", "Trusted contact not found.", 404);
    }

    return apiPrivateSuccess({
      contact: mapTrustedContact(data as TrustedContactRow),
    });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/passenger/trusted-contacts");
  }
}

export async function DELETE(request: Request) {
  try {
    const { supabase, user } = await requirePassenger(request);
    const contactId = requireUuid(
      new URL(request.url).searchParams.get("id"),
      "contact ID"
    );

    const { data, error } = await supabase
      .schema("public")
      .from("trusted_contacts")
      .delete()
      .eq("id", contactId)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (error) {
      throw new ApiError(
        "INTERNAL_ERROR",
        "Trusted contact could not be removed.",
        500,
        error
      );
    }
    if (!data) {
      throw new ApiError("INVALID_REQUEST", "Trusted contact not found.", 404);
    }

    return apiPrivateSuccess({ deletedId: data.id });
  } catch (error) {
    return apiErrorResponse(error, "DELETE /api/passenger/trusted-contacts");
  }
}
