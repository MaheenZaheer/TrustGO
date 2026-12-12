import { NextResponse } from "next/server";

export type ApiErrorCode =
  | "AUTH_REQUIRED"
  | "PROFILE_REQUIRED"
  | "ACCOUNT_INACTIVE"
  | "PASSENGER_REQUIRED"
  | "DRIVER_REQUIRED"
  | "ADMIN_REQUIRED"
  | "VEHICLE_NOT_FOUND"
  | "INVALID_REQUEST"
  | "FARE_CONFIG_INVALID"
  | "DRIVERS_UNAVAILABLE"
  | "ROUTE_UNAVAILABLE"
  | "BOOKING_NOT_FOUND"
  | "BOOKING_CONFLICT"
  | "BOOKING_FAILED"
  | "INTERNAL_ERROR";

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly status: number,
    readonly logDetail?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function apiSuccess<T>(data: T, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

export function apiPrivateSuccess<T>(data: T, status = 200) {
  const response = apiSuccess(data, status);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export function apiErrorResponse(error: unknown, context: string) {
  if (error instanceof ApiError) {
    if (error.logDetail !== undefined) {
      console.error(`[${context}]`, error.logDetail);
    }

    return NextResponse.json(
      {
        success: false,
        error: {
          code: error.code,
          message: error.message,
        },
      },
      { status: error.status }
    );
  }

  console.error(`[${context}]`, error);
  return NextResponse.json(
    {
      success: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
      },
    },
    { status: 500 }
  );
}
