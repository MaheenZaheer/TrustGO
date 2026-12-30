"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PaginationControls, PortalIcon, type PortalIconName } from "@/components/portal-ui";
import { LivePhotoVerificationCard } from "@/components/LivePhotoVerificationCard";
import { FareNegotiationPanel } from "@/components/FareNegotiationPanel";
import {
  isFemaleRideRequiringLivePhoto,
  type LivePhotoVerificationState,
} from "@/lib/live-photo-verification";
import { readApiResponse } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";
import {
  DRIVER_DOCUMENT_LABELS,
  REQUIRED_DRIVER_DOCUMENT_TYPES,
  type DriverDocumentType,
} from "@/lib/driver-verification";
import { formatRelativeTime } from "@/lib/geo";
import {
  formatCurrencyPkr,
  getStatusBadgeClasses,
  getStatusLabel,
  type AssignedPassengerDetails,
  type RideRecord,
} from "@/lib/rides";

const DriverRideMap = dynamic(() => import("@/components/DriverRideMap"), {
  ssr: false,
  loading: () => <div className="h-64 animate-pulse rounded-2xl bg-[#E2EAEC]" />,
});

function readDriverRideRoute(value: unknown): [number, number][] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 10_000) return [];
  const points: [number, number][] = [];
  for (const point of value) {
    if (
      !Array.isArray(point) ||
      point.length < 2 ||
      typeof point[0] !== "number" ||
      !Number.isFinite(point[0]) ||
      point[0] < -180 ||
      point[0] > 180 ||
      typeof point[1] !== "number" ||
      !Number.isFinite(point[1]) ||
      point[1] < -90 ||
      point[1] > 90
    ) return [];
    points.push([point[1], point[0]]);
  }
  return points;
}

type DriverProfile = {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  role: string;
  gender: string | null;
  gender_verified: boolean;
  accept_male_passengers?: boolean;
  is_active: boolean;
};

type VehicleRecord = {
  id: string;
  driver_id: string;
  vehicle_type: string;
  make: string;
  model: string;
  color: string;
  registration_number: string;
  is_verified: boolean;
};

type DriverLocationRecord = {
  driver_id: string;
  latitude: number;
  longitude: number;
  is_online: boolean;
  is_available: boolean;
  updated_at: string;
};

type DriverGpsFix = {
  lat: number;
  lng: number;
  accuracy: number;
  capturedAt: number;
};

const RIDE_GPS_MAX_AGE_MS = 45_000;
const RIDE_GPS_MAX_ACCURACY_METERS = 250;

type DriverVerificationApplication = {
  id: string;
  status: "draft" | "pending" | "approved" | "rejected";
  rejection_reason: string | null;
};

export default function DriverDashboardPage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [userId, setUserId] = useState("");
  const [profile, setProfile] = useState<DriverProfile | null>(null);
  const [persistedAccountRole, setPersistedAccountRole] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState<VehicleRecord | null>(null);
  const [verificationApplication, setVerificationApplication] =
    useState<DriverVerificationApplication | null>(null);
  const [verificationDocuments, setVerificationDocuments] = useState<
    Array<{ id: string; document_type: DriverDocumentType }>
  >([]);
  const [verificationLoaded, setVerificationLoaded] = useState(false);
  const [locationRow, setLocationRow] = useState<DriverLocationRecord | null>(
    null
  );

  const [isOnline, setIsOnline] = useState(false);
  const [isAvailable, setIsAvailable] = useState(true);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const coordsRef = useRef<DriverGpsFix | null>(null);
  const [gpsStatus, setGpsStatus] = useState("");
  const watchIdRef = useRef<number | null>(null);

  // Vehicle form fields
  const [vehicleType, setVehicleType] = useState("Standard");
  const [vehicleMake, setVehicleMake] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [vehicleColor, setVehicleColor] = useState("");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [savingSetup, setSavingSetup] = useState(false);
  const [genderInput, setGenderInput] = useState("");
  const [acceptMalePassengers, setAcceptMalePassengers] = useState(false);

  // Rides state
  const [pendingRides, setPendingRides] = useState<RideRecord[]>([]);
  const [myRides, setMyRides] = useState<RideRecord[]>([]);
  const [earnings, setEarnings] = useState<{
    completed_rides: number;
    paid_rides: number;
    total_paid_fares: number | string;
  } | null>(null);
  const [passengerDetailsByRide, setPassengerDetailsByRide] = useState<
    Record<string, AssignedPassengerDetails>
  >({});

  const [loading, setLoading] = useState(true);
  const [busyRideId, setBusyRideId] = useState<string | null>(null);
  const [ridePinInput, setRidePinInput] = useState("");
  const [livePhotoState, setLivePhotoState] =
    useState<LivePhotoVerificationState | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [monitorEvaluation, setMonitorEvaluation] = useState<{
    rideId: string;
    routeDeviationKm: number;
    isRouteDeviation: boolean;
    isUnusualStop: boolean;
    stoppedMinutes: number;
  } | null>(null);
  /*
   * TEMPORARILY DISABLED FOR UNIVERSITY EVALUATION.
   * TRUSTGO EMERGENCY SOS FEATURE.
   *
   * The SOS database integration currently has a schema mismatch:
   * PGRST204 — missing column 'message' on 'sos_incidents'.
   *
   * Do not enable this dashboard functionality until the complete
   * SOS database schema, API and administrator delivery workflow
   * have been verified end-to-end.
   *
   * Restore after backend integration testing.
   */
  // const [sosBusy, setSosBusy] = useState(false);
  // const [sosNotes, setSosNotes] = useState("");
  // const [sosConfirmedMessage, setSosConfirmedMessage] = useState("");
  const [notifications, setNotifications] = useState<
    Array<{
      id: string;
      title: string;
      message: string;
      type: string;
      is_read: boolean;
      created_at: string;
    }>
  >([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const activeAssignedRide = useMemo(
    () =>
      myRides.find(
        (ride) => ride.status === "accepted" || ride.status === "ongoing"
      ) ?? null,
    [myRides]
  );
  const activeRideId = activeAssignedRide?.id ?? null;
  const activeRideStatus = activeAssignedRide?.status ?? null;
  const activeAssignedRideRef = useRef<RideRecord | null>(null);
  useEffect(() => {
    activeAssignedRideRef.current = activeAssignedRide;
  }, [activeAssignedRide]);

  const loadPassengerDetails = useCallback(
    async (rideList: RideRecord[]) => {
      const activeOrRecent = rideList.slice(0, 5);
      if (activeOrRecent.length === 0) return;

      const entries = await Promise.all(
        activeOrRecent.map(async (ride) => {
          try {
            const params = new URLSearchParams({ rideId: ride.id });
            const response = await fetch(
              `/api/driver/rides/passenger?${params}`,
              { cache: "no-store" }
            );
            const result = await readApiResponse<{
              passenger: AssignedPassengerDetails | null;
            }>(response);
            return result.passenger
              ? ([ride.id, result.passenger] as const)
              : null;
          } catch {
            setError("Passenger details are temporarily unavailable.");
            return null;
          }
        })
      );

      setPassengerDetailsByRide((prev) => {
        const next = { ...prev };
        for (const entry of entries) {
          if (entry) next[entry[0]] = entry[1];
        }
        return next;
      });
    },
    []
  );

  const loadNotifications = useCallback(async () => {
    try {
      const response = await fetch("/api/notifications", { cache: "no-store" });
      const result = await readApiResponse<{
        notifications: Array<{
          id: string;
          title: string;
          message: string;
          type: string;
          is_read: boolean;
          created_at: string;
        }>;
      }>(response);
      setNotifications(result.notifications);
    } catch {
      // Non-fatal if migration 010 is not yet applied
    }
  }, []);

  const loadDriverRides = useCallback(
    async () => {
      try {
        const response = await fetch("/api/driver/rides", {
          cache: "no-store",
        });
        const result = await readApiResponse<{
          pendingRides: RideRecord[];
          myRides: RideRecord[];
          earnings: {
            completed_rides: number;
            paid_rides: number;
            total_paid_fares: number | string;
          } | null;
        }>(response);
        setPendingRides(result.pendingRides);
        const assignedList = result.myRides;
        setMyRides(assignedList);
        setEarnings(result.earnings);
        void loadPassengerDetails(assignedList);
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Driver bookings could not be loaded. Please try again."
        );
      }
    },
    [loadPassengerDetails]
  );

  // Upsert driver GPS location to Supabase
  const publishLocation = useCallback(
    async (
      lat: number | null,
      lng: number | null,
      online: boolean,
      available: boolean
    ) => {
      try {
        const response = await fetch("/api/driver/location", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(lat !== null && lng !== null ? { lat, lng } : {}),
            online,
            available,
          }),
        });
        const result = await readApiResponse<{
          location: DriverLocationRecord | null;
        }>(response);

        if (result.location) {
          setLocationRow(result.location);
        }
        if (lat !== null && lng !== null) {
          setGpsStatus(`GPS synced (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
        }
        if (online && available && !activeAssignedRideRef.current) {
          void loadDriverRides();
        }
        return true;
      } catch (locationError) {
        const messageText = locationError instanceof Error
          ? locationError.message
          : "Your driver location could not be updated.";
        setError(messageText);
        return false;
      }
    },
    [loadDriverRides]
  );

  // Initialize authenticated driver profile, vehicle, and location
  useEffect(() => {
    let active = true;
    let currentSessionUserId: string | null = null;

    async function init() {
      try {
        const { data: authData, error: authError } =
          await supabase.auth.getUser();
        if (!active) return;

        if (authError || !authData.user) {
          router.replace("/login");
          return;
        }

        const uid = authData.user.id;
        currentSessionUserId = uid;
        setUserId(uid);

        const identityResponse = await fetch("/api/auth/me", { cache: "no-store" });
        const identity = await readApiResponse<{
          profile: { id: string; role: string; is_active: boolean };
        }>(identityResponse);
        if (!active) return;
        setPersistedAccountRole(identity.profile.role);
        if (identity.profile.id !== uid) {
          setProfile(null);
          throw new Error("The authenticated session and saved TrustGO profile do not match. Sign out and back in, then contact support if the issue continues.");
        }
        if (identity.profile.role !== "driver") {
          setProfile(null);
          setError(
            `This signed-in account is recorded as “${identity.profile.role}” in public.users. Driver APIs correctly require a saved driver role. Sign in with your driver account, or ask a TrustGO administrator to correct the account record if it is wrong.`
          );
          return;
        }

        const response = await fetch("/api/driver/profile", {
          cache: "no-store",
        });
        const dashboard = await readApiResponse<{
          profile: DriverProfile;
          vehicle: VehicleRecord | null;
          location: DriverLocationRecord | null;
          issues?: string[];
        }>(response);
        if (!active) return;

        const typedProfile = dashboard.profile;
        setProfile(typedProfile);
        setGenderInput(typedProfile.gender?.toLowerCase() || "");
        setAcceptMalePassengers(typedProfile.accept_male_passengers === true);
        if (dashboard.issues?.length) {
          setError(dashboard.issues.join(" "));
        }

        try {
          const verificationResponse = await fetch("/api/driver/verification", {
            cache: "no-store",
          });
          const verification = await readApiResponse<{
            application: DriverVerificationApplication | null;
            documents: Array<{ id: string; document_type: DriverDocumentType }>;
          }>(verificationResponse);
          if (active) {
            setVerificationApplication(verification.application);
            setVerificationDocuments(verification.documents ?? []);
            setVerificationLoaded(true);
          }
        } catch {
          if (active) {
            setVerificationApplication(null);
            setVerificationDocuments([]);
            setVerificationLoaded(true);
            setError(
              "Your verification status could not be checked. You cannot go online until it is available."
            );
          }
        }
        if (!active) return;

        if (dashboard.vehicle) {
          const v = dashboard.vehicle;
          setVehicle(v);
          setVehicleType(v.vehicle_type || "Standard");
          setVehicleMake(v.make || "");
          setVehicleModel(v.model || "");
          setVehicleColor(v.color || "");
          setVehiclePlate(v.registration_number || "");
        }

        const l = dashboard.location;
        if (l) {
          setLocationRow(l);
          const isLocationFresh =
            Number.isFinite(new Date(l.updated_at).getTime()) &&
            Date.now() - new Date(l.updated_at).getTime() <= 15 * 60 * 1000;
          setIsOnline(l.is_online && isLocationFresh);
          setIsAvailable(l.is_online && l.is_available && isLocationFresh);
          const currentCoords: DriverGpsFix = {
            lat: l.latitude,
            lng: l.longitude,
            accuracy: Number.POSITIVE_INFINITY,
            capturedAt: Date.parse(l.updated_at),
          };
          coordsRef.current = currentCoords;
          setCoords(currentCoords);
          if (l.is_online && !isLocationFresh) {
            void publishLocation(null, null, false, false);
          }
        }

        if (typedProfile.role === "driver") {
          await Promise.all([loadDriverRides(), loadNotifications()]);
        }
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your driver dashboard."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) {
        router.replace("/login");
        return;
      }
      if (currentSessionUserId && session.user.id !== currentSessionUserId) {
        window.location.reload();
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [supabase, router, loadDriverRides, loadNotifications, publishLocation]);

  // Realtime subscription on rides and notifications
  useEffect(() => {
    if (!userId || profile?.role !== "driver") return;

    const channel = supabase
      .channel(`driver-rides-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "rides",
        },
        () => {
          void loadDriverRides();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "user_notifications",
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void loadNotifications();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, userId, profile?.role, loadDriverRides, loadNotifications]);

  // Keep a fresh browser GPS fix while online or assigned to an active ride.
  useEffect(() => {
    const hasActiveRide = activeRideId !== null;
    if (!userId || profile?.role !== "driver" || (!isOnline && !hasActiveRide)) {
      if (watchIdRef.current !== null && typeof window !== "undefined" && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (!("geolocation" in navigator)) {
      const unsupportedTimer = window.setTimeout(() => {
        setGpsStatus("This browser does not support GPS location updates.");
      }, 0);
      return () => window.clearTimeout(unsupportedTimer);
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const lat = Number(position.coords.latitude.toFixed(6));
        const lng = Number(position.coords.longitude.toFixed(6));
        const currentCoords: DriverGpsFix = {
          lat,
          lng,
          accuracy: position.coords.accuracy,
          capturedAt: Number.isFinite(position.timestamp)
            ? position.timestamp
            : Date.now(),
        };
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          !Number.isFinite(currentCoords.accuracy) ||
          currentCoords.accuracy < 0
        ) {
          setGpsStatus("The browser returned an invalid GPS fix. Waiting for another fix.");
          return;
        }
        coordsRef.current = currentCoords;
        setCoords(currentCoords);
        setGpsStatus(
          `GPS fix received (${Math.round(currentCoords.accuracy)} m accuracy).`
        );
        if (!activeAssignedRideRef.current) {
          void publishLocation(lat, lng, true, isAvailable);
        }
      },
      (geoErr) => {
        const message =
          geoErr.code === geoErr.PERMISSION_DENIED
            ? "Location permission was denied. GPS updates have stopped."
            : geoErr.code === geoErr.POSITION_UNAVAILABLE
            ? "Your current location is unavailable."
            : "GPS timed out. Waiting for a location update.";
        setGpsStatus(message);
        if (
          geoErr.code === geoErr.PERMISSION_DENIED &&
          !activeAssignedRideRef.current
        ) {
          void publishLocation(null, null, false, false).then((updated) => {
            if (updated) {
              setIsOnline(false);
              setIsAvailable(false);
            }
          });
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      }
    );

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [
    userId,
    profile?.role,
    isOnline,
    isAvailable,
    activeRideId,
    activeRideStatus,
    publishLocation,
  ]);

  // Publish ride-scoped driver coordinates every 10 seconds, without overlapping requests.
  useEffect(() => {
    if (!userId || profile?.role !== "driver" || !activeRideId) return;

    let disposed = false;
    let inFlight = false;
    let rideStatusRefreshInFlight = false;
    const rideId = activeRideId;
    const publishActiveRideFix = async () => {
      const fix = coordsRef.current;
      const ageMs = fix ? Date.now() - fix.capturedAt : Number.POSITIVE_INFINITY;
      if (
        !fix ||
        !Number.isFinite(fix.accuracy) ||
        fix.accuracy > RIDE_GPS_MAX_ACCURACY_METERS ||
        ageMs < -15_000 ||
        ageMs > RIDE_GPS_MAX_AGE_MS
      ) {
        setGpsStatus("Waiting for a fresh, accurate GPS fix for this ride.");
        return;
      }
      if (inFlight || disposed) return;

      inFlight = true;
      setGpsStatus("Sharing your live ride location.");
      try {
        const response = await fetch("/api/safety/monitor", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rideId,
            lat: fix.lat,
            lng: fix.lng,
            accuracy: fix.accuracy,
            capturedAt: new Date(fix.capturedAt).toISOString(),
          }),
        });
        const monitorData = await readApiResponse<{
          evaluation: {
            routeDeviationKm: number;
            isRouteDeviation: boolean;
            isUnusualStop: boolean;
            stoppedMinutes: number;
          };
          createdAlerts: Array<{ alert_type: string }>;
        }>(response);
        if (!disposed) {
          setMonitorEvaluation({
            rideId,
            ...monitorData.evaluation,
          });
        }
        setGpsStatus(
          `Ride location shared • ${Math.round(fix.accuracy)} m GPS accuracy.`
        );
        setError("");
      } catch (locationError) {
        setGpsStatus(
          "Ride location update failed. Retrying automatically when the connection returns."
        );
        if (locationError instanceof Error) setError(locationError.message);
      } finally {
        inFlight = false;
      }
    };

    void publishActiveRideFix();
    const intervalId = window.setInterval(() => {
      void publishActiveRideFix();
    }, 10_000);
    const rideStatusRefreshId = window.setInterval(() => {
      if (disposed || rideStatusRefreshInFlight) return;
      rideStatusRefreshInFlight = true;
      void loadDriverRides().finally(() => {
        rideStatusRefreshInFlight = false;
      });
    }, 15_000);
    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      window.clearInterval(rideStatusRefreshId);
    };
  }, [
    userId,
    profile?.role,
    activeRideId,
    activeRideStatus,
    publishLocation,
    loadDriverRides,
  ]);

  useEffect(() => {
    if (!isOnline || activeRideId || !coordsRef.current) return;

    const heartbeatId = window.setInterval(() => {
      const currentCoords = coordsRef.current;
      if (currentCoords && Date.now() - currentCoords.capturedAt <= RIDE_GPS_MAX_AGE_MS) {
        void publishLocation(
          currentCoords.lat,
          currentCoords.lng,
          true,
          isAvailable
        );
      }
    }, 60_000);

    return () => window.clearInterval(heartbeatId);
  }, [isOnline, isAvailable, activeRideId, publishLocation]);

  async function handleToggleOnline() {
    if (!userId) return;
    setError("");
    setMessage("");

    if (!isOnline) {
      if (typeof window === "undefined" || !("geolocation" in navigator)) {
        setError("Your browser does not support GPS geolocation.");
        return;
      }

      setGpsStatus("Requesting browser GPS location...");
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const lat = Number(position.coords.latitude.toFixed(6));
          const lng = Number(position.coords.longitude.toFixed(6));
          const currentCoords: DriverGpsFix = {
            lat,
            lng,
            accuracy: position.coords.accuracy,
            capturedAt: Number.isFinite(position.timestamp)
              ? position.timestamp
              : Date.now(),
          };
          if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            !Number.isFinite(currentCoords.accuracy) ||
            currentCoords.accuracy < 0
          ) {
            setGpsStatus("The browser returned an invalid GPS fix. Try again when GPS is available.");
            return;
          }
          coordsRef.current = currentCoords;
          setCoords(currentCoords);
          const nextAvailable = activeAssignedRide ? false : true;
          const ok = await publishLocation(
            lat,
            lng,
            true,
            nextAvailable
          );
          if (ok) {
            setIsOnline(true);
            setIsAvailable(nextAvailable);
            setMessage(
              "You are now online and visible to nearby TrustGO passengers."
            );
          }
        },
        (geoErr) => {
          setGpsStatus("");
          setError(
            geoErr.code === geoErr.PERMISSION_DENIED
              ? "Location permission is required to go online."
              : geoErr.code === geoErr.POSITION_UNAVAILABLE
              ? "Your current location is unavailable. Try again when GPS is available."
              : "GPS timed out. Please try going online again."
          );
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    } else {
      const updated = await publishLocation(null, null, false, false);
      if (!updated) {
        return;
      }
      setIsOnline(false);
      setIsAvailable(false);
      setMessage("You are now offline.");
    }
  }

  async function handleToggleAvailability() {
    if (!userId || !isOnline || !coords) return;
    setError("");
    const nextAvailable = !isAvailable;
    const ok = await publishLocation(coords.lat, coords.lng, true, nextAvailable);
    if (ok) {
      setIsAvailable(nextAvailable);
    }
  }

  async function handleSaveDriverSetup(event: React.FormEvent) {
    event.preventDefault();
    if (!userId) return;
    if (genderInput !== "female" && genderInput !== "male") {
      setError("Select your gender before saving your driver profile.");
      return;
    }
    const cleanMake = vehicleMake.trim();
    const cleanModel = vehicleModel.trim();
    const cleanColor = vehicleColor.trim();
    const cleanPlate = vehiclePlate.trim();
    if (!cleanMake || !cleanModel || !cleanColor || !cleanPlate) {
      setError("Complete vehicle make, model, color, and plate number.");
      return;
    }
    setError("");
    setMessage("");
    setSavingSetup(true);

    try {
      const profileNeedsUpdate =
        Boolean(genderInput) &&
        (genderInput !== (profile?.gender?.toLowerCase() ?? "") ||
          (genderInput === "female"
            ? acceptMalePassengers !== (profile?.accept_male_passengers === true)
            : profile?.accept_male_passengers === true));

      if (profileNeedsUpdate) {
        const profileResponse = await fetch("/api/driver/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            gender: genderInput,
            acceptMalePassengers:
              genderInput === "female" ? acceptMalePassengers : false,
          }),
        });
        const profileResult = await readApiResponse<{
          profile: Pick<
            DriverProfile,
            "id" | "gender" | "gender_verified" | "accept_male_passengers"
          >;
        }>(profileResponse);
        setProfile((current) =>
          current
            ? {
                ...current,
                gender: profileResult.profile.gender,
                gender_verified: profileResult.profile.gender_verified,
                accept_male_passengers:
                  profileResult.profile.accept_male_passengers,
              }
            : current
        );
        setAcceptMalePassengers(
          profileResult.profile.accept_male_passengers === true
        );
      }

      const response = await fetch("/api/driver/vehicle", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(vehicle ? { vehicleId: vehicle.id } : {}),
          vehicleType,
          make: cleanMake,
          model: cleanModel,
          color: cleanColor,
          registrationNumber: cleanPlate,
        }),
      });
      const result = await readApiResponse<{ vehicle: VehicleRecord }>(response);
      setVehicle(result.vehicle);
      setMessage(
        result.vehicle.is_verified
          ? "Vehicle details saved."
          : "Vehicle details saved. An administrator must verify the vehicle before you can go online."
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save driver setup."
      );
    } finally {
      setSavingSetup(false);
    }
  }

  async function handleAcceptRide(ride: RideRecord) {
    if (!userId || !vehicle?.id) {
      setError("Complete your driver and vehicle setup before accepting rides.");
      return;
    }
    setError("");
    setMessage("");
    setBusyRideId(ride.id);

    try {
      const response = await fetch("/api/driver/rides/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId: ride.id, vehicleId: vehicle.id }),
      });
      await readApiResponse<{ booking: RideRecord }>(response);
      setIsAvailable(false);

      setMessage(
        `Ride accepted! Booking ${ride.id} is now assigned to you.`
      );
      await loadDriverRides();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not accept ride.");
    } finally {
      setBusyRideId(null);
    }
  }

  async function handleRejectRide(ride: RideRecord) {
    setError("");
    setMessage("");
    setBusyRideId(ride.id);

    try {
      const response = await fetch("/api/driver/rides/reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId: ride.id }),
      });
      await readApiResponse<{ rejected: boolean }>(response);
      setMessage("This request has been dismissed from your list.");
      await loadDriverRides();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "This booking could not be dismissed."
      );
    } finally {
      setBusyRideId(null);
    }
  }

  const activeRideLivePhotoLoaded =
    livePhotoState?.rideId === activeAssignedRide?.id;
  const activeRideNeedsLivePhoto =
    activeAssignedRide?.status === "accepted" &&
    (activeRideLivePhotoLoaded
      ? Boolean(livePhotoState?.requiredForRide)
      : isFemaleRideRequiringLivePhoto(activeAssignedRide) ||
        profile?.gender?.trim().toLowerCase() === "female");
  const activeRideLivePhotoApproved =
    !activeRideNeedsLivePhoto ||
    Boolean(
      activeRideLivePhotoLoaded &&
        livePhotoState?.passengerConfirmed &&
        livePhotoState?.driverConfirmed &&
        !livePhotoState?.mismatchBlocked
    );

  async function handleUpdateRideStatus(
    rideId: string,
    nextStatus: "ongoing" | "completed" | "cancelled"
  ) {
    if (!userId) return;
    if (nextStatus === "ongoing" && !activeRideLivePhotoApproved) {
      setError(
        "Complete live photo verification and wait for both approvals before starting this female ride."
      );
      return;
    }
    if (nextStatus === "ongoing" && !/^[0-9]{4}$/.test(ridePinInput.trim())) {
      setError("Enter the passenger's 4-digit Ride PIN before starting the ride.");
      return;
    }
    setError("");
    setMessage("");
    setBusyRideId(rideId);

    try {
      if (nextStatus === "completed") {
        const response = await fetch("/api/driver/rides/completion-request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rideId }),
        });
        await readApiResponse<{ completionRequest: unknown }>(response);
        setMessage("Arrival request sent to the passenger. The ride remains ongoing until they confirm.");
        await loadDriverRides();
        return;
      }
      const response = await fetch("/api/driver/rides/status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rideId,
          status: nextStatus,
          ...(nextStatus === "ongoing" ? { pin: ridePinInput.trim() } : {}),
        }),
      });
      await readApiResponse<{ booking: RideRecord }>(response);

      if (nextStatus === "ongoing") {
        setRidePinInput("");
      }

      if (nextStatus === "cancelled" && isOnline && coords) {
        setIsAvailable(true);
      }

      setMessage(`Booking status updated to "${nextStatus}".`);
      await loadDriverRides();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update ride status."
      );
    } finally {
      setBusyRideId(null);
    }
  }

  /*
   * TEMPORARILY DISABLED FOR UNIVERSITY EVALUATION.
   * TRUSTGO EMERGENCY SOS FEATURE.
   *
   * The SOS database integration currently has a schema mismatch:
   * PGRST204 — missing column 'message' on 'sos_incidents'.
   *
   * Do not enable this dashboard functionality until the complete
   * SOS database schema, API and administrator delivery workflow
   * have been verified end-to-end.
   *
   * Restore after backend integration testing.
   */
  /*
  async function handleDriverSos() {
    setError("");
    setSosConfirmedMessage("");
    setSosBusy(true);
    try {
      const sendSos = async (rideIdToSend?: string) => {
        const response = await fetch("/api/safety/sos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(rideIdToSend ? { rideId: rideIdToSend } : {}),
            ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
            notes: sosNotes,
          }),
        });
        return readApiResponse<{
          confirmed: boolean;
          notificationDelivered: boolean;
        }>(response);
      };

      let result: { confirmed: boolean; notificationDelivered: boolean };
      try {
        result = await sendSos(activeAssignedRide?.id);
      } catch (firstErr) {
        if (
          activeAssignedRide?.id &&
          firstErr instanceof Error &&
          firstErr.message.toLowerCase().includes("not found")
        ) {
          result = await sendSos(undefined);
        } else {
          throw firstErr;
        }
      }

      if (result.confirmed) {
        setSosConfirmedMessage(
          result.notificationDelivered
            ? "SOS alert confirmed and logged for TrustGO safety administrators."
            : "SOS incident recorded for safety administrators (in-app notification pending)."
        );
        setSosNotes("");
      }
    } catch (sosError) {
      setError(
        sosError instanceof Error
          ? sosError.message
          : "SOS could not be recorded. Call local emergency services directly."
      );
    } finally {
      setSosBusy(false);
    }
  }
  */

  async function handleDisputeCompletion(rideId: string) {
    setBusyRideId(rideId);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/rides/completion-dispute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rideId,
          reason: "Passenger has not confirmed arrival at destination.",
        }),
      });
      await readApiResponse<{ dispute: unknown }>(response);
      setMessage("Completion dispute submitted for TrustGO administrator review.");
      await loadDriverRides();
    } catch (disputeErr) {
      setError(
        disputeErr instanceof Error
          ? disputeErr.message
          : "Completion dispute could not be submitted."
      );
    } finally {
      setBusyRideId(null);
    }
  }

  async function handleMarkNotificationsRead() {
    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAllRead: true }),
      });
      if (response.ok) {
        setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      }
    } catch {
      // Ignore transient errors
    }
  }

  async function handleLogout() {
    if (userId && isOnline && coords) {
      await publishLocation(coords.lat, coords.lng, false, false);
    }
    await supabase.auth.signOut();
    router.replace("/login");
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7FAF9] text-[#010202]">
        <p className="text-sm font-medium text-[#52645F]">
          Loading Driver Portal...
        </p>
      </main>
    );
  }

  if (!profile || profile.role !== "driver") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7FAF9] px-4 text-[#010202]">
        <div className="max-w-md rounded-2xl border border-[#E2EAEC] bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-extrabold">Driver Portal Access</h1>
          {error ? (
            <p role="alert" className="mt-2 text-sm text-[#52645F]">
              {error}
            </p>
          ) : (
            <p className="mt-2 text-sm text-[#52645F]">
              This dashboard is restricted to accounts registered with the{" "}
              <span className="font-semibold">driver</span> role.
            </p>
          )}
          <div className="mt-5 flex justify-center gap-3">
            <Link
              href={persistedAccountRole === "admin" ? "/admin" : "/passenger"}
              className="rounded-xl bg-[#1B554B] px-4 py-2.5 text-sm font-semibold text-white"
            >
              {persistedAccountRole === "admin"
                ? "Go to Admin Dashboard"
                : "Go to Passenger Dashboard"}
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-[#D7E3E5] px-4 py-2.5 text-sm font-semibold text-[#1B554B]"
            >
              Log out
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#F3F5F8] text-slate-900 md:flex">
      <aside className="hidden w-64 shrink-0 flex-col bg-[#0B1220] px-4 py-6 text-white shadow-xl md:sticky md:top-0 md:flex md:h-screen">
        <Link href="/driver" className="flex items-center gap-3 rounded-2xl px-2 py-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-xs font-black text-slate-950 shadow-md shadow-emerald-500/20">TG</span>
          <span><span className="block text-lg font-extrabold tracking-tight">Trust<span className="text-emerald-400">GO</span></span><span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">Driver workspace</span></span>
        </Link>
        <div className="mt-7 rounded-2xl border border-white/10 bg-white/5 p-3">
          <p className="text-xs text-white/55">Signed in as</p>
          <p className="mt-1 truncate text-sm font-semibold">{profile.full_name}</p>
        </div>
        <nav aria-label="Driver workspace navigation" className="mt-6 flex flex-col gap-1.5">
          {([
            ["#driver-overview", "Overview & earnings", "overview"],
            ["#ride-requests", "Ride requests", "car"],
            ["#active-ride", "Active journey", "map-pin"],
            ["#driver-profile", "Profile & vehicle", "user"],
            ["#ride-history", "Ride history", "history"],
            ["/driver/verification", "Verification centre", "review"],
          ] as [string, string, PortalIconName][]).map(([href, label, icon], index) => (
            href.startsWith("/") ? (
              <Link key={href} href={href} className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-white/70 hover:bg-white/10 hover:text-white"><PortalIcon name={icon} className="h-5 w-5" />{label}</Link>
            ) : (
              <a key={href} href={href} className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium ${index === 0 ? "bg-white/10 text-white" : "text-white/70 hover:bg-white/10 hover:text-white"}`}><PortalIcon name={icon} className="h-5 w-5" />{label}</a>
            )
          ))}
        </nav>
        <div className="mt-auto rounded-2xl bg-[#24B491] p-4 text-[#010202]">
          <p className="text-xs font-bold uppercase tracking-wide">Safety comes first</p>
          <p className="mt-1 text-xs leading-5 text-[#123F37]">Ride PIN, live GPS and journey alerts stay connected to each assigned ride.</p>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-center gap-2">
              <Link href="/" className="text-xl font-extrabold">
                Trust<span className="text-[#1B554B]">GO</span>
              </Link>
              <span className="rounded-full bg-[#E7F7F2] px-2.5 py-0.5 text-xs font-bold text-[#1B554B]">
                DRIVER PORTAL
              </span>
            </div>
            <h1 className="mt-1 text-2xl font-extrabold">
              Welcome, {profile.full_name}
            </h1>
            <p role="status" aria-live="polite" className="text-xs text-[#52645F]">
              {gpsStatus ||
                (coords
                  ? `GPS: ${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}${
                      locationRow
                        ? ` • Updated ${formatRelativeTime(locationRow.updated_at)}`
                        : ""
                    }`
                  : "Go online to broadcast your GPS location to nearby passengers.")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleOnline}
              disabled={
                Boolean(activeAssignedRide) ||
                (!isOnline &&
                  (!vehicle?.is_verified ||
                    !profile.is_active ||
                    verificationApplication?.status !== "approved"))
              }
              title={
                activeAssignedRide
                  ? "Location sharing stays active until this ride ends."
                  : isOnline
                  ? undefined
                  : !profile.is_active
                  ? "Your driver account is inactive."
                  : !vehicle?.is_verified
                  ? "A verified vehicle is required to go online."
                  : !verificationLoaded
                    ? "Driver verification status is being checked."
                    : verificationApplication?.status !== "approved"
                      ? "An approved driver verification application is required to go online."
                      : undefined
              }
              className={`rounded-xl px-4 py-2.5 text-sm font-bold text-white transition ${
                isOnline
                  ? "bg-emerald-700 hover:bg-emerald-800"
                  : "bg-gray-600 hover:bg-gray-700"
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {isOnline ? "● Online (Click to Go Offline)" : "○ Go Online"}
            </button>

            {isOnline && (
              <button
                type="button"
                onClick={handleToggleAvailability}
                disabled={Boolean(activeAssignedRide)}
                className={`rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
                  isAvailable
                    ? "border-[#1B554B] bg-[#E7F7F2] text-[#1B554B]"
                    : "border-amber-300 bg-amber-50 text-amber-800"
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {isAvailable ? "Available for Rides" : "Busy / Unavailable"}
              </button>
            )}

            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-[#D7E3E5] px-4 py-2.5 text-sm font-semibold text-[#1B554B] hover:bg-[#F1F8F7]"
            >
              Log out
            </button>
          </div>
        </header>

        <nav aria-label="Driver workspace navigation" className="sticky top-0 z-20 mb-5 flex gap-2 overflow-x-auto rounded-2xl border border-[#E2EAEC] bg-white/90 p-2 shadow-sm backdrop-blur md:hidden">
          <a href="#driver-overview" className="tg-nav-link shrink-0 px-3 py-2 text-xs font-semibold sm:text-sm">Overview</a>
          <a href="#ride-requests" className="tg-nav-link shrink-0 px-3 py-2 text-xs font-semibold sm:text-sm">Requests</a>
          <a href="#active-ride" className="tg-nav-link shrink-0 px-3 py-2 text-xs font-semibold sm:text-sm">Active ride</a>
          <a href="#driver-profile" className="tg-nav-link shrink-0 px-3 py-2 text-xs font-semibold sm:text-sm">Profile &amp; vehicle</a>
          <a href="#ride-history" className="tg-nav-link shrink-0 px-3 py-2 text-xs font-semibold sm:text-sm">History</a>
        </nav>
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {message && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-[#B7E9DC] bg-[#E7F7F2] p-4 text-sm font-medium text-[#123F37]"
          >
            {message}
          </div>
        )}

        {/*
         * TEMPORARILY DISABLED FOR UNIVERSITY EVALUATION.
         * TRUSTGO EMERGENCY SOS FEATURE.
         *
         * The SOS database integration currently has a schema mismatch:
         * PGRST204 — missing column 'message' on 'sos_incidents'.
         *
         * Do not enable this dashboard functionality until the complete
         * SOS database schema, API and administrator delivery workflow
         * have been verified end-to-end.
         *
         * Restore after backend integration testing.
         */}
        {/*
        <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/70 p-3.5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-red-700">Emergency SOS</p>
            <p className="mt-1 text-xs text-red-800">Available with or without an active ride. Location is included when available.</p>
            {sosConfirmedMessage && <p role="status" className="mt-1 text-xs font-semibold text-red-800">{sosConfirmedMessage}</p>}
          </div>
          <button
            type="button"
            onClick={() => void handleDriverSos()}
            disabled={sosBusy}
            className="rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {sosBusy ? "Sending SOS..." : "Send SOS"}
          </button>
        </section>
        */}

        {verificationLoaded &&
          (!vehicle?.is_verified ||
            verificationApplication?.status !== "approved") && (() => {
            const uploadedTypes = new Set(
              verificationDocuments.map((doc) => doc.document_type)
            );
            const missingDocs = REQUIRED_DRIVER_DOCUMENT_TYPES.filter(
              (type) => !uploadedTypes.has(type)
            );
            return (
              <section
                aria-label="Driver verification onboarding status"
                className="mb-6 rounded-2xl border border-amber-200 bg-amber-50/90 p-5 text-sm text-amber-950"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                      Availability Locked Until Verification Approval
                    </p>
                    <h2 className="mt-1 text-base font-extrabold">
                      {!vehicle
                        ? "Step 1: Add your vehicle details below"
                        : verificationApplication?.status === "rejected"
                          ? "Application Rejected — Re-upload Required Documents"
                          : verificationApplication?.status === "pending" &&
                              missingDocs.length === 0
                            ? "Application Pending Admin Review"
                            : "Step 2: Upload Required Verification Documents"}
                    </h2>
                    <p className="mt-1 text-xs leading-5 text-amber-900">
                      {!vehicle
                        ? "Save your gender and vehicle details first, then submit all 6 verification documents for review."
                        : verificationApplication?.status === "rejected"
                          ? `Reason: ${
                              verificationApplication.rejection_reason ||
                              "Please upload clearer documents."
                            }`
                          : missingDocs.length > 0
                            ? `Missing documents (${missingDocs.length}): ${missingDocs
                                .map((t) => DRIVER_DOCUMENT_LABELS[t])
                                .join(", ")}.`
                            : "All 6 required documents are submitted. You will be able to go online once an administrator approves your application."}
                    </p>
                  </div>
                  <Link
                    href="/driver/verification"
                    className="shrink-0 rounded-xl bg-[#1B554B] px-4 py-2 text-xs font-bold text-white hover:bg-[#123F37]"
                  >
                    Open Verification Portal →
                  </Link>
                </div>
              </section>
            );
          })()}

        <section id="driver-overview" className="scroll-mt-20 mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <div className="rounded-2xl border border-[#E2EAEC] bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#52645F]">
              Vehicle verification
            </p>
            <p className="mt-1 font-bold">
              {vehicle?.is_verified ? "Verified" : "Pending verification"}
            </p>
          </div>
          <div className="rounded-2xl border border-[#E2EAEC] bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#52645F]">
              Driver application
            </p>
            <p className="mt-1 font-bold capitalize">
              {verificationApplication?.status ?? "Not submitted"}
            </p>
            <Link
              href="/driver/verification"
              className="mt-2 inline-block text-xs font-semibold text-[#1B554B] underline"
            >
              View or submit documents
            </Link>
          </div>
          <div className="rounded-2xl border border-[#E2EAEC] bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#52645F]">
              Gender verification
            </p>
            <p className="mt-1 font-bold">
              {profile.gender_verified
                ? "Gender verified"
                : "Not verified"}
            </p>
          </div>
          <div className="rounded-2xl border border-[#E2EAEC] bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#52645F]">
              Completed rides
            </p>
            <p className="mt-1 font-bold tabular-nums">{earnings?.completed_rides ?? 0}</p>
            <p className="text-xs text-[#52645F]">Based on your completed ride records</p>
          </div>
          <div className="rounded-2xl border border-[#E2EAEC] bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#52645F]">
              Paid completed fares
            </p>
            <p className="mt-1 font-bold text-[#1B554B]">
              {formatCurrencyPkr(earnings?.total_paid_fares)}
            </p>
            <p className="text-xs text-[#52645F]">
              {earnings
                ? `${earnings.paid_rides} paid of ${earnings.completed_rides} completed rides`
                : "Earnings unavailable"}
            </p>
          </div>
        </section>

        {/* Active Assigned Ride */}
        {activeAssignedRide && (
          <section id="active-ride" className="scroll-mt-20 mb-6 rounded-2xl border border-[#1B554B] bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#1B554B]">
                  Your Active Ride
                </p>
                <h2 className="mt-0.5 text-xl font-extrabold">
                  {activeAssignedRide.ride_category ||
                    activeAssignedRide.ride_type}{" "}
                  •{" "}
                  {formatCurrencyPkr(
                    activeAssignedRide.final_fare ??
                      activeAssignedRide.estimated_fare
                  )}
                </h2>
              </div>
              <span
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${getStatusBadgeClasses(
                  activeAssignedRide.status
                )}`}
              >
                {getStatusLabel(activeAssignedRide.status)}
              </span>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5 rounded-2xl bg-[#F1F8F7] p-4 text-sm">
                <p>
                  <span className="font-semibold text-[#1B554B]">Pickup:</span>{" "}
                  {activeAssignedRide.pickup_address}
                </p>
                <p>
                  <span className="font-semibold text-rose-600">
                    Destination:
                  </span>{" "}
                  {activeAssignedRide.destination_address}
                </p>
                <p className="text-xs text-[#52645F]">
                  {activeAssignedRide.distance_km} km •{" "}
                  {activeAssignedRide.estimated_duration_minutes ?? "—"} min •{" "}
                  Payment:{" "}
                  {(activeAssignedRide.payment_method || "cash").toUpperCase()}
                </p>
                <div className="mt-4 overflow-hidden rounded-2xl border border-[#D7E3E5] bg-white p-1.5">
                  <div className="mb-1 flex items-center justify-between gap-2 px-2 py-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#1B554B]">Journey map</span>
                    <span className="text-[10px] text-[#52645F]">Live driver GPS</span>
                  </div>
                  <div className="h-64 overflow-hidden rounded-xl">
                    <DriverRideMap
                      pickup={{ lat: activeAssignedRide.pickup_latitude, lng: activeAssignedRide.pickup_longitude, name: activeAssignedRide.pickup_address }}
                      destination={{ lat: activeAssignedRide.destination_latitude, lng: activeAssignedRide.destination_longitude, name: activeAssignedRide.destination_address }}
                      driverLocation={coords}
                      routeCoordinates={readDriverRideRoute(activeAssignedRide.route_coordinates)}
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-[#F7FAF9] p-4 text-sm">
                <p className="text-xs font-bold uppercase tracking-wider text-[#1B554B]">
                  Passenger
                </p>
                {passengerDetailsByRide[activeAssignedRide.id] ? (
                  <div className="mt-1 space-y-1">
                    <p className="font-bold">
                      {passengerDetailsByRide[activeAssignedRide.id].full_name}
                    </p>
                    {passengerDetailsByRide[activeAssignedRide.id].phone && (
                      <p className="text-xs text-[#52645F]">
                        Phone:{" "}
                        {passengerDetailsByRide[activeAssignedRide.id].phone}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-[#52645F]">
                    Loading passenger contact...
                  </p>
                )}

                <div className="mt-4 space-y-3">
                  {activeAssignedRide.status === "accepted" && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#cde5dc] bg-white p-3">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={ridePinInput}
                        disabled={!activeRideLivePhotoApproved}
                        onChange={(e) =>
                          setRidePinInput(e.target.value.replace(/\D/g, "").slice(0, 4))
                        }
                        placeholder="4-digit Ride PIN"
                        className="w-36 rounded-lg border border-[#D7E3E5] px-3 py-1.5 font-mono text-sm font-bold tracking-widest outline-none focus:border-[#1B554B] disabled:bg-gray-100"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateRideStatus(activeAssignedRide.id, "ongoing")
                        }
                        disabled={
                          busyRideId === activeAssignedRide.id ||
                          !activeRideLivePhotoApproved
                        }
                        className="rounded-xl bg-[#1B554B] px-4 py-2 text-xs font-bold text-white hover:bg-[#123F37] disabled:opacity-50"
                      >
                        {!activeRideLivePhotoApproved
                          ? "Verify Live Photos First"
                          : "Verify PIN & Start Ride"}
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {activeAssignedRide.status === "ongoing" && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateRideStatus(
                              activeAssignedRide.id,
                              "completed"
                            )
                          }
                          disabled={busyRideId === activeAssignedRide.id}
                          className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          Request completion
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleDisputeCompletion(activeAssignedRide.id)
                          }
                          disabled={busyRideId === activeAssignedRide.id}
                          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                        >
                          Dispute / Admin review
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateRideStatus(activeAssignedRide.id, "cancelled")
                      }
                      disabled={busyRideId === activeAssignedRide.id}
                      className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      Cancel Ride
                    </button>
                  </div>

                  {activeAssignedRide.status === "accepted" && (
                    <FareNegotiationPanel
                      rideId={activeAssignedRide.id}
                      role="driver"
                      estimatedFare={activeAssignedRide.estimated_fare}
                      finalFare={activeAssignedRide.final_fare}
                      agreedFare={activeAssignedRide.agreed_fare}
                      fareLockedAt={activeAssignedRide.fare_locked_at}
                      rideStatus={activeAssignedRide.status}
                      onFareUpdated={() => void loadDriverRides()}
                    />
                  )}

                  {activeAssignedRide.status === "ongoing" &&
                    monitorEvaluation &&
                    monitorEvaluation.rideId === activeAssignedRide.id && (
                      <div
                        role="status"
                        className={`rounded-xl border p-3 text-xs ${
                          monitorEvaluation.isRouteDeviation ||
                          monitorEvaluation.isUnusualStop
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-[#CDEFE5] bg-white text-[#1B554B]"
                        }`}
                      >
                        <p className="font-bold uppercase tracking-wider">
                          Journey Monitoring
                        </p>
                        <p className="mt-1">
                          {monitorEvaluation.isRouteDeviation
                            ? `Route deviation alert: ${monitorEvaluation.routeDeviationKm} km from expected corridor.`
                            : `On expected route (${monitorEvaluation.routeDeviationKm} km corridor variance).`}
                          {monitorEvaluation.isUnusualStop
                            ? ` Unusual stop alert: stationary for ${monitorEvaluation.stoppedMinutes} min.`
                            : ""}
                        </p>
                      </div>
                    )}

                  {/*
                   * TEMPORARILY DISABLED FOR UNIVERSITY EVALUATION.
                   * TRUSTGO EMERGENCY SOS FEATURE.
                   *
                   * The SOS database integration currently has a schema mismatch:
                   * PGRST204 — missing column 'message' on 'sos_incidents'.
                   *
                   * Do not enable this dashboard functionality until the complete
                   * SOS database schema, API and administrator delivery workflow
                   * have been verified end-to-end.
                   *
                   * Restore after backend integration testing.
                   */}
                  {/*
                  <div className="space-y-2 rounded-xl border border-red-200 bg-red-50/70 p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                      Driver Emergency SOS
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        value={sosNotes}
                        onChange={(e) => setSosNotes(e.target.value)}
                        maxLength={250}
                        placeholder="Optional emergency details"
                        className="min-w-0 flex-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-red-500"
                      />
                      <button
                        type="button"
                        onClick={() => void handleDriverSos()}
                        disabled={sosBusy}
                        className="rounded-xl bg-red-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {sosBusy ? "Sending..." : "SOS Alert"}
                      </button>
                    </div>
                    {sosConfirmedMessage && (
                      <p role="status" className="text-xs font-semibold text-red-800">
                        {sosConfirmedMessage}
                      </p>
                    )}
                  </div>
                  */}
                </div>
              </div>
            </div>
            {activeAssignedRide.status === "accepted" && (
              <div className="mt-4">
                <LivePhotoVerificationCard
                  rideId={activeAssignedRide.id}
                  role="driver"
                  onStatusChange={setLivePhotoState}
                  onRideCancelled={() => {
                    void loadDriverRides();
                    void loadNotifications();
                  }}
                />
              </div>
            )}
          </section>
        )}

        <div className="min-w-0 space-y-6">
          {/* Incoming Pending Requests — full width for comfortable reading & negotiation */}
          <section id="ride-requests" className="scroll-mt-20 min-w-0 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold">
                  Pending Ride Requests ({pendingRides.length})
                </h2>
                <p className="text-xs text-[#52645F]">
                  New passenger requests appear automatically via Supabase Realtime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadDriverRides()}
                className="text-xs font-semibold text-[#1B554B] hover:underline"
              >
                Refresh
              </button>
            </div>

            {pendingRides.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CDEFE5] bg-[#F7FAF9] p-6 text-center text-sm text-[#52645F]">
                No pending ride requests right now.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingRides.map((ride) => (
                  <article
                    key={ride.id}
                    className="rounded-xl border border-[#E2EAEC] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-[#E7F7F2] px-2.5 py-0.5 text-xs font-bold text-[#1B554B]">
                          {ride.ride_category || ride.ride_type}
                        </span>
                        <span className="rounded-full border border-[#D7E3E5] bg-[#F7FAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1B554B]">
                          {ride.driver_gender_preference === "female"
                            ? "Female driver only"
                            : ride.driver_gender_preference === "male"
                              ? "Male driver"
                              : "Either driver"}
                        </span>
                        <span className="font-mono text-[11px] text-[#7B8C88]">
                          {ride.id}
                        </span>
                      </div>
                      <span className="text-lg font-extrabold text-[#1B554B]">
                        {formatCurrencyPkr(
                          ride.final_fare ?? ride.estimated_fare
                        )}
                      </span>
                    </div>

                    <div className="mt-2.5 space-y-1 text-xs text-[#52645F]">
                      <p className="break-words">
                        <span className="font-semibold text-[#010202]">
                          Pickup:
                        </span>{" "}
                        {ride.pickup_address}
                      </p>
                      <p className="break-words">
                        <span className="font-semibold text-[#010202]">
                          Destination:
                        </span>{" "}
                        {ride.destination_address}
                      </p>
                    </div>

                    <FareNegotiationPanel
                      rideId={ride.id}
                      role="driver"
                      estimatedFare={ride.estimated_fare}
                      finalFare={ride.final_fare}
                      agreedFare={ride.agreed_fare}
                      fareLockedAt={ride.fare_locked_at}
                      rideStatus={ride.status}
                      onFareUpdated={() => void loadDriverRides()}
                    />

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#eef5f2] pt-3">
                      <span className="text-xs text-[#687A75]">
                        {ride.distance_km ?? "—"} km •{" "}
                        {ride.estimated_duration_minutes ?? "—"} min •{" "}
                        {(ride.payment_method || "cash").toUpperCase()}
                        <br />
                        Requested{" "}
                        {formatRelativeTime(ride.requested_at ?? ride.created_at)}
                      </span>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleRejectRide(ride)}
                          disabled={busyRideId === ride.id}
                          className="rounded-xl border border-[#D7E3E5] px-3 py-2 text-xs font-semibold text-[#52645F] transition hover:bg-[#F1F8F7] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAcceptRide(ride)}
                          disabled={
                            busyRideId === ride.id ||
                            Boolean(activeAssignedRide) ||
                            !isOnline ||
                            !isAvailable
                          }
                          className="rounded-xl bg-[#1B554B] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#123F37] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {busyRideId === ride.id
                            ? "Working..."
                            : activeAssignedRide
                            ? "Finish current ride first"
                            : !isOnline || !isAvailable
                            ? "Go online first"
                            : "Accept Ride →"}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Driver Vehicle & Gender Setup + Recent Assigned Rides — spacious 2-column row */}
          <section id="driver-profile" className="scroll-mt-20 grid min-w-0 gap-6 lg:grid-cols-2 lg:items-start">
            <form
              onSubmit={handleSaveDriverSetup}
              className="min-w-0 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <h2 className="text-lg font-bold">Driver & Vehicle Profile</h2>
              <p className="mt-1 text-xs text-[#52645F]">
                Vehicle details are reviewed before your account can receive rides.
              </p>

              <div className="mt-4 space-y-3 text-sm">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1B554B]">
                    Self-reported gender
                  </label>
                  <select
                    value={genderInput}
                    disabled={profile.gender_verified || Boolean(vehicle?.is_verified)}
                    onChange={(event) => {
                      const nextGender = event.target.value;
                      setGenderInput(nextGender);
                      if (nextGender !== "female") {
                        setAcceptMalePassengers(false);
                      }
                    }}
                    required
                    className="w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-sm outline-none focus:border-[#1B554B] disabled:bg-[#F1F8F7] disabled:text-[#52645F]"
                  >
                    <option value="" disabled>
                      Select gender
                    </option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                  </select>
                  <p className="mt-1 text-[11px] text-[#52645F]">
                    Female-driver preference matching stays disabled until an administrator verifies this information.
                  </p>
                </div>
                {genderInput === "female" && (
                  <label className="flex items-start gap-2.5 rounded-xl border border-[#E2EAEC] bg-[#F7FAF9] p-3 text-xs text-[#1B554B]">
                    <input
                      type="checkbox"
                      checked={acceptMalePassengers}
                      onChange={(event) =>
                        setAcceptMalePassengers(event.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 rounded border-[#D7E3E5] text-[#1B554B]"
                    />
                    <span>
                      <span className="font-semibold text-[#010202]">
                        Allow male passengers to book my rides
                      </span>
                      <span className="mt-0.5 block text-[11px] text-[#52645F]">
                        Off by default. Enable only if you explicitly want to receive ride requests from male passengers.
                      </span>
                    </span>
                  </label>
                )}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1B554B]">
                    Vehicle category
                  </label>
                  <select
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-sm outline-none focus:border-[#1B554B]"
                  >
                    {vehicleType &&
                      !["Standard", "Premium", "SUV"].includes(vehicleType) && (
                        <option value={vehicleType}>
                          {vehicleType} (unsupported category)
                        </option>
                      )}
                    <option value="Standard">Standard</option>
                    <option value="Premium">Premium</option>
                    <option value="SUV">SUV</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1B554B]">
                      Make
                    </label>
                    <input
                      value={vehicleMake}
                      onChange={(e) => setVehicleMake(e.target.value)}
                      required
                      maxLength={80}
                      placeholder="e.g. Suzuki"
                      className="w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-sm outline-none focus:border-[#1B554B]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1B554B]">
                      Model
                    </label>
                    <input
                      value={vehicleModel}
                      onChange={(e) => setVehicleModel(e.target.value)}
                      required
                      maxLength={80}
                      placeholder="e.g. Alto"
                      className="w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-sm outline-none focus:border-[#1B554B]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1B554B]">
                      Color
                    </label>
                    <input
                      value={vehicleColor}
                      onChange={(e) => setVehicleColor(e.target.value)}
                      required
                      maxLength={40}
                      placeholder="e.g. White"
                      className="w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-sm outline-none focus:border-[#1B554B]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1B554B]">
                      Plate Number
                    </label>
                    <input
                      value={vehiclePlate}
                      onChange={(e) => setVehiclePlate(e.target.value)}
                      required
                      maxLength={24}
                      placeholder="e.g. LEA-1234"
                      className="w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-sm outline-none focus:border-[#1B554B]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingSetup}
                  className="w-full rounded-xl bg-[#1B554B] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#123F37] disabled:opacity-50"
                >
                  {savingSetup ? "Saving..." : "Save Vehicle Info"}
                </button>
              </div>
            </form>

            {notifications.length > 0 && (
              <div className="rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">Notifications</h2>
                  {notifications.some((n) => !n.is_read) && (
                    <button
                      type="button"
                      onClick={() => void handleMarkNotificationsRead()}
                      className="text-xs font-semibold text-[#1B554B] hover:underline"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {notifications.slice(0, 5).map((notif) => (
                    <div
                      key={notif.id}
                      className={`rounded-xl border p-3 text-xs ${
                        notif.is_read
                          ? "border-[#E2EAEC] bg-[#fbfdfc] text-[#52645F]"
                          : "border-[#B7E9DC] bg-[#E7F7F2]/50 text-[#010202]"
                      }`}
                    >
                      <p className="font-bold">{notif.title}</p>
                      <p className="mt-0.5">{notif.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div id="ride-history" className="scroll-mt-20 rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
              <h2 className="mb-3 text-lg font-bold">
                Ride History ({myRides.length})
              </h2>
              {myRides.length === 0 ? (
                <p className="text-xs text-[#52645F]">
                  Accepted and completed rides will appear here.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {myRides
                    .slice((historyPage - 1) * 5, historyPage * 5)
                    .map((ride) => (
                    <div
                      key={ride.id}
                      className="rounded-xl border border-[#E2EAEC] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">
                          {ride.ride_category || ride.ride_type}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClasses(
                            ride.status
                          )}`}
                        >
                          {getStatusLabel(ride.status)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[#52645F]">
                        To: {ride.destination_address}
                      </p>
                      <p className="mt-1 font-bold text-[#1B554B]">
                        {formatCurrencyPkr(
                          ride.final_fare ?? ride.estimated_fare
                        )}
                      </p>
                    </div>
                  ))}
                  <PaginationControls
                    page={historyPage}
                    pageSize={5}
                    total={myRides.length}
                    onPageChange={setHistoryPage}
                  />
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
      </main>
    </div>
  );
}
