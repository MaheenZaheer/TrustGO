import type { RideStatus } from "@/lib/pricing";

type DriverRideStatus = Extract<RideStatus, "ongoing" | "completed" | "cancelled">;

export function canPassengerCancelRide(status: string): boolean {
  return status === "pending" || status === "accepted";
}

export function canDriverTransitionRide(
  currentStatus: string,
  nextStatus: DriverRideStatus
): boolean {
  return (
    (currentStatus === "accepted" &&
      (nextStatus === "ongoing" || nextStatus === "cancelled")) ||
    (currentStatus === "ongoing" &&
      (nextStatus === "completed" || nextStatus === "cancelled"))
  );
}
