import type { PaymentMethod, RideStatus } from "./pricing";

export type MapLocation = {
  name: string;
  lat: number;
  lng: number;
};

export type NearbyDriver = {
  driver_id: string;
  driver_name: string;
  driver_gender: string | null;
  vehicle_type: string;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_color: string | null;
  latitude: number;
  longitude: number;
  updated_at: string;
  distance_km: number;
};

export type AssignedDriverDetails = {
  driver_id: string;
  full_name: string;
  phone: string | null;
  gender: string | null;
  vehicle_type: string | null;
  make: string | null;
  model: string | null;
  color: string | null;
  registration_number: string | null;
};

export type AssignedDriverLocation = {
  latitude: number;
  longitude: number;
  updated_at: string;
};

export type AssignedPassengerDetails = {
  passenger_id: string;
  full_name: string;
  phone: string | null;
};

export type RideRecord = {
  id: string;
  passenger_id: string;
  driver_id: string | null;
  vehicle_id: string | null;
  pickup_address: string;
  pickup_latitude: number;
  pickup_longitude: number;
  destination_address: string;
  destination_latitude: number;
  destination_longitude: number;
  ride_category: string | null;
  ride_type: string;
  driver_gender_preference?: string | null;
  distance_km: number | null;
  rate_per_km: number;
  estimated_duration_minutes: number | null;
  base_fare: number | null;
  additional_fare: number | null;
  estimated_fare: number | null;
  final_fare: number | null;
  agreed_fare?: number | null;
  fare_locked_at?: string | null;
  payment_method: PaymentMethod | string | null;
  payment_status: string | null;
  status: RideStatus | string;
  requested_at: string | null;
  accepted_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  route_coordinates?: unknown;
  created_at: string;
  updated_at: string;
};

export const ACTIVE_RIDE_STATUSES: string[] = ["pending", "accepted", "ongoing"];

export function isActiveRideStatus(status: string): boolean {
  return ACTIVE_RIDE_STATUSES.includes(status);
}

export function getStatusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Pending driver";
    case "accepted":
      return "Driver assigned";
    case "ongoing":
      return "Ride in progress";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

export function getStatusBadgeClasses(status: string): string {
  switch (status) {
    case "pending":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "accepted":
      return "bg-sky-50 text-sky-800 border-sky-200";
    case "ongoing":
      return "bg-[#e0f2eb] text-[#078879] border-[#b8ddd0]";
    case "completed":
      return "bg-emerald-50 text-emerald-800 border-emerald-200";
    case "cancelled":
      return "bg-red-50 text-red-700 border-red-200";
    default:
      return "bg-gray-100 text-gray-700 border-gray-200";
  }
}

export function formatCurrencyPkr(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined || amount === "") {
    return "PKR —";
  }
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) return "PKR —";
  return `PKR ${numeric.toLocaleString(undefined, {
    minimumFractionDigits: numeric % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function sanitizePhoneForDisplay(
  phone: string | null | undefined
): string | null {
  if (typeof phone !== "string") return null;
  const trimmed = phone.trim();
  if (!trimmed || trimmed.includes("@")) return null;
  return trimmed;
}

export type FareOfferRecord = {
  id: string;
  ride_id: string;
  proposer_id: string;
  proposer_role: "passenger" | "driver";
  amount: number;
  currency: string;
  status: "pending" | "accepted" | "rejected" | "superseded" | "expired";
  notes: string | null;
  responded_by: string | null;
  responded_at: string | null;
  expires_at: string | null;
  created_at: string;
};
