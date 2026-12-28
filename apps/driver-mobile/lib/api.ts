import { supabase } from "./supabase";
const apiUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, "");
if (!apiUrl) throw new Error("Set EXPO_PUBLIC_API_URL to the TrustGO web/backend origin.");
export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); this.name = "ApiError"; } }
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new ApiError("Sign in to continue.", 401);
  const response = await fetch(`${apiUrl}${path}`, { ...init, headers: { Accept: "application/json", Authorization: `Bearer ${data.session.access_token}`, ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...init.headers } });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) throw new ApiError(payload?.error?.message ?? "TrustGO could not complete this request.", response.status);
  return payload.data as T;
}
export type Ride = { id: string; status: string; ride_category?: string | null; pickup_address: string; pickup_latitude: number; pickup_longitude: number; destination_address: string; destination_latitude: number; destination_longitude: number; estimated_fare: number | null; final_fare: number | null; distance_km: number | null; created_at: string; driver_id: string | null };
export type Vehicle = { id: string; vehicle_type: string; make: string; model: string; color: string; registration_number: string; is_verified: boolean };
export type DriverPayload = { pendingRides: Ride[]; myRides: Ride[]; earnings: { total_earnings?: number; completed_rides?: number } | null };
