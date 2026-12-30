"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LivePhotoVerificationCard } from "@/components/LivePhotoVerificationCard";
import { FareNegotiationPanel } from "@/components/FareNegotiationPanel";
import { formatSafetyAlertDetails } from "@/lib/live-photo-verification";
import { readApiResponse } from "@/lib/api/client";
import { PortalIcon } from "@/components/portal-ui";
import { createClient } from "@/lib/supabase/client";
import {
  formatRelativeTime,
  haversineDistanceKm,
  type GeoPoint,
} from "@/lib/geo";
import {
  calculateFareBreakdown,
  findRideCategory,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  type RideCategoryConfig,
} from "@/lib/pricing";
import {
  formatCurrencyPkr,
  getStatusBadgeClasses,
  getStatusLabel,
  isActiveRideStatus,
  sanitizePhoneForDisplay,
  type AssignedDriverDetails,
  type AssignedDriverLocation,
  type MapLocation,
  type NearbyDriver,
  type RideRecord,
} from "@/lib/rides";

const PassengerMap = dynamic(() => import("./PassengerMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[420px] items-center justify-center rounded-2xl bg-[#E7F7F2] text-sm font-medium text-[#52645F]">
      Loading interactive Lahore map...
    </div>
  ),
});

const DEFAULT_LAHORE_PICKUP: MapLocation = {
  name: "UET Lahore",
  lat: 31.577,
  lng: 74.357,
};

const RADIUS_OPTIONS_KM = [3, 5, 10] as const;

type GeoResult = {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
};

async function fetchLocationResults(
  query: string,
  signal?: AbortSignal
): Promise<GeoResult[]> {
  const params = new URLSearchParams({
    q: `${query}, Lahore, Punjab, Pakistan`,
    format: "jsonv2",
    limit: "5",
    countrycodes: "pk",
    viewbox: "74.05,31.80,74.55,31.25",
    bounded: "1",
  });

  const response = await fetch(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    signal ? { signal } : undefined
  );

  if (!response.ok) {
    throw new Error("Location search is temporarily unavailable.");
  }

  return (await response.json()) as GeoResult[];
}

function useLocationSuggestions(
  query: string,
  lastAppliedQuery: { current: string },
  setSuggestions: (results: GeoResult[]) => void
) {
  const requestIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    requestIdRef.current += 1;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
    }
  }, []);

  useEffect(() => {
    cancel();
    const trimmed = query.trim();
    if (trimmed.length < 3 || trimmed === lastAppliedQuery.current) {
      setSuggestions([]);
      return;
    }

    const requestId = requestIdRef.current;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const controller = new AbortController();
      controllerRef.current = controller;
      void fetchLocationResults(trimmed, controller.signal)
        .then((results) => {
          if (controllerRef.current !== controller) return;
          controllerRef.current = null;
          if (requestIdRef.current !== requestId) return;
          setSuggestions(results);
        })
        .catch(() => {
          if (controllerRef.current === controller) {
            controllerRef.current = null;
          }
          // Typing searches do not show the error banner.
        });
    }, 400);

    return cancel;
  }, [query, cancel, lastAppliedQuery, setSuggestions]);

  return { requestIdRef, cancel };
}

function readStoredRideRoute(value: unknown): [number, number][] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 10_000) {
    return [];
  }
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
    ) {
      return [];
    }
    points.push([point[1], point[0]]);
  }
  return points;
}

export default function PassengerPage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [userId, setUserId] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [accountRole, setAccountRole] = useState<string | null>(null);
  const [accountLoading, setAccountLoading] = useState(true);
  const [accountError, setAccountError] = useState("");

  // Passenger GPS & map locations
  const [currentLocation, setCurrentLocation] = useState<GeoPoint | null>(null);
  const [locationLoading, setLocationLoading] = useState(true);
  const [locationError, setLocationError] = useState("");
  const pickupInitializedFromGps = useRef(false);

  const [pickup, setPickup] = useState<MapLocation>(DEFAULT_LAHORE_PICKUP);
  const [destination, setDestination] = useState<MapLocation | null>(null);
  const [pickupQuery, setPickupQuery] = useState(DEFAULT_LAHORE_PICKUP.name);
  const [destinationQuery, setDestinationQuery] = useState("");
  const [pickupSuggestions, setPickupSuggestions] = useState<GeoResult[]>([]);
  const [destinationSuggestions, setDestinationSuggestions] = useState<
    GeoResult[]
  >([]);
  const lastAppliedPickupQuery = useRef(DEFAULT_LAHORE_PICKUP.name);
  const lastAppliedDestinationQuery = useRef("");
  const pickupSuggestionControl = useLocationSuggestions(
    pickupQuery,
    lastAppliedPickupQuery,
    setPickupSuggestions
  );
  const destinationSuggestionControl = useLocationSuggestions(
    destinationQuery,
    lastAppliedDestinationQuery,
    setDestinationSuggestions
  );
  const [mapSelectionMode, setMapSelectionMode] = useState<
    "none" | "pickup" | "destination"
  >("none");

  // Nearby drivers state
  const [searchRadiusKm, setSearchRadiusKm] = useState<number>(5);
  const [nearbyDrivers, setNearbyDrivers] = useState<NearbyDriver[]>([]);
  const [driversLoading, setDriversLoading] = useState(false);
  const [driversError, setDriversError] = useState("");
  const nearbyRequestId = useRef(0);

  // Route & pricing state
  const [categories, setCategories] = useState<RideCategoryConfig[]>([]);
  const [pricingConfigReady, setPricingConfigReady] = useState(false);
  const [pricingError, setPricingError] = useState("");
  const [selectedCategoryName, setSelectedCategoryName] =
    useState<string>("Standard");
  const [passengerGender, setPassengerGender] = useState<"" | "female" | "male">("");
  const [savingGender, setSavingGender] = useState(false);
  const [driverGenderPreference, setDriverGenderPreference] = useState<
    "female" | "male" | "either"
  >("either");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [customProposedFare, setCustomProposedFare] = useState("");

  const [routeCoordinates, setRouteCoordinates] = useState<[number, number][]>(
    []
  );
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [journeyMinutes, setJourneyMinutes] = useState<number | null>(null);

  // Action & feedback state
  const [searching, setSearching] = useState<"pickup" | "destination" | "">("");
  const [routing, setRouting] = useState(false);
  const [booking, setBooking] = useState(false);
  const bookingInProgress = useRef(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Bookings & live driver assignment state
  const [rides, setRides] = useState<RideRecord[]>([]);
  const [ridesLoading, setRidesLoading] = useState(true);
  const [assignedDriversByRide, setAssignedDriversByRide] = useState<
    Record<string, AssignedDriverDetails>
  >({});
  const [assignedDriverLocationState, setAssignedDriverLocationState] =
    useState<{ rideId: string; location: AssignedDriverLocation | null } | null>(null);

  // Journey safety, trusted contacts, & notifications state
  const [ridePin, setRidePin] = useState<{
    pinCode: string;
    verifiedAt: string | null;
  } | null>(null);
  const [ridePinError, setRidePinError] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const [shareRideId, setShareRideId] = useState("");
  const [shareExpiresAt, setShareExpiresAt] = useState("");
  const [sharingRide, setSharingRide] = useState(false);
  const [revokingShare, setRevokingShare] = useState(false);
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
  const [completionBusy, setCompletionBusy] = useState(false);
  const [completionMessage, setCompletionMessage] = useState("");
  // const [sosNotes, setSosNotes] = useState("");
  // const [sosConfirmedMessage, setSosConfirmedMessage] = useState("");
  const [safetyAlerts, setSafetyAlerts] = useState<
    Array<{
      id: string;
      alert_type: string;
      severity: string;
      details: string;
      created_at: string;
    }>
  >([]);
  const [trustedContacts, setTrustedContacts] = useState<
    Array<{ id: string; name: string; phone: string; relationship: string }>
  >([]);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactRelation, setContactRelation] = useState("");
  const [savingContact, setSavingContact] = useState(false);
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

  const selectedCategory = useMemo(
    () => findRideCategory(categories, selectedCategoryName) ?? categories[0] ?? null,
    [categories, selectedCategoryName]
  );

  const fareBreakdown = useMemo(
    () =>
      selectedCategory
        ? calculateFareBreakdown(selectedCategory, distanceKm)
        : null,
    [selectedCategory, distanceKm]
  );

  const activeRide = useMemo(
    () => rides.find((ride) => isActiveRideStatus(ride.status)) ?? null,
    [rides]
  );

  const activeRideRouteCoordinates = useMemo(
    () => readStoredRideRoute(activeRide?.route_coordinates),
    [activeRide?.route_coordinates]
  );
  const mapPickup = useMemo(
    () =>
      activeRide
        ? {
            name: activeRide.pickup_address,
            lat: activeRide.pickup_latitude,
            lng: activeRide.pickup_longitude,
          }
        : pickup,
    [activeRide, pickup]
  );
  const mapDestination = useMemo(
    () =>
      activeRide
        ? {
            name: activeRide.destination_address,
            lat: activeRide.destination_latitude,
            lng: activeRide.destination_longitude,
          }
        : destination,
    [activeRide, destination]
  );
  const mapRouteCoordinates =
    activeRideRouteCoordinates.length > 1
      ? activeRideRouteCoordinates
      : routeCoordinates;

  useEffect(() => {
    if (
      !activeRide?.driver_id ||
      (activeRide.status !== "accepted" && activeRide.status !== "ongoing")
    ) {
      return;
    }

    let disposed = false;
    let timeoutId: number | undefined;
    const rideId = activeRide.id;

    const refreshLocation = async () => {
      try {
        const params = new URLSearchParams({ rideId });
        const response = await fetch(
          `/api/rides/driver/location?${params.toString()}`,
          { cache: "no-store" }
        );
        const result = await readApiResponse<{
          location: AssignedDriverLocation | null;
        }>(response);
        if (!disposed) {
          setAssignedDriverLocationState({ rideId, location: result.location });
        }
      } catch {
        if (!disposed) setAssignedDriverLocationState({ rideId, location: null });
      } finally {
        if (!disposed) timeoutId = window.setTimeout(refreshLocation, 10_000);
      }
    };

    void refreshLocation();
    return () => {
      disposed = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [activeRide?.id, activeRide?.driver_id, activeRide?.status]);

  const hasActiveAssignedRide = Boolean(
    activeRide?.driver_id &&
      (activeRide.status === "accepted" || activeRide.status === "ongoing")
  );
  const assignedDriverLocation =
    assignedDriverLocationState &&
    hasActiveAssignedRide &&
    assignedDriverLocationState.rideId === activeRide?.id
      ? assignedDriverLocationState.location
      : null;

  const recentRides = useMemo(() => rides.slice(0, 5), [rides]);

  const driverSearchCenter = useMemo<GeoPoint>(
    () => ({ lat: pickup.lat, lng: pickup.lng }),
    [pickup.lat, pickup.lng]
  );

  const loadTrustedContacts = useCallback(async () => {
    try {
      const response = await fetch("/api/passenger/trusted-contacts", {
        cache: "no-store",
      });
      const result = await readApiResponse<{
        contacts: Array<{
          id: string;
          name: string;
          phone: string;
          relationship: string;
        }>;
      }>(response);
      setTrustedContacts(result.contacts);
    } catch {
      // Non-fatal if migration 010 is not yet applied
    }
  }, []);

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

  // Load validated fare rates through the server API; no client-side fallback is used.
  const loadFareConfigs = useCallback(async () => {
    setPricingError("");
    try {
      const response = await fetch("/api/rides/config", { cache: "no-store" });
      const result = await readApiResponse<{
        categories: RideCategoryConfig[];
      }>(response);
      setCategories(result.categories);
      setPricingConfigReady(true);
    } catch (fareErr) {
      setPricingConfigReady(false);
      const msg =
        fareErr instanceof Error
          ? fareErr.message
          : "Ride pricing could not be loaded.";
      setPricingError(msg);
      throw fareErr;
    }
  }, []);

  // Fetch assigned driver details safely for rides that have a driver_id
  const loadDriverDetailsForRides = useCallback(
    async (rideList: RideRecord[]) => {
      const ridesNeedingDriver = rideList.filter(
        (ride) => Boolean(ride.driver_id)
      );
      if (ridesNeedingDriver.length === 0) return;

      const entries = await Promise.all(
        ridesNeedingDriver.slice(0, 5).map(async (ride) => {
          try {
            const params = new URLSearchParams({ rideId: ride.id });
            const response = await fetch(`/api/rides/driver?${params}`, {
              cache: "no-store",
            });
            const result = await readApiResponse<{
              driver: AssignedDriverDetails | null;
            }>(response);
            return result.driver
              ? ([ride.id, result.driver] as const)
              : null;
          } catch {
            setError("Assigned driver details are temporarily unavailable.");
            return null;
          }
        })
      );

      setAssignedDriversByRide((prev) => {
        const next = { ...prev };
        for (const entry of entries) {
          if (entry) {
            next[entry[0]] = entry[1];
          }
        }
        return next;
      });
    },
    []
  );

  // Load the authenticated passenger's booking history through the server.
  const loadPassengerRides = useCallback(
    async () => {
      setRidesLoading(true);
      try {
        const response = await fetch("/api/rides", { cache: "no-store" });
        const result = await readApiResponse<{ rides: RideRecord[] }>(response);
        const loaded = result.rides.slice(0, 10);
        setRides(loaded);
        void loadDriverDetailsForRides(loaded);
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Your bookings could not be loaded. Please try again."
        );
      } finally {
        setRidesLoading(false);
      }
    },
    [loadDriverDetailsForRides]
  );

  const effectiveDriverGenderPreference = useMemo<
    "female" | "male" | "either"
  >(() => {
    if (passengerGender !== "female") {
      return "male";
    }
    return driverGenderPreference;
  }, [passengerGender, driverGenderPreference]);

  // Fetch nearby available drivers within configurable radius from Supabase RPC
  const loadNearbyDrivers = useCallback(
    async (
      center: GeoPoint,
      radiusKm: number,
      rideCategory: string,
      preference: "female" | "male" | "either"
    ) => {
      if (!userId) return;
      const requestId = ++nearbyRequestId.current;
      setDriversLoading(true);
      setDriversError("");

      try {
        const params = new URLSearchParams({
          lat: String(center.lat),
          lng: String(center.lng),
          radiusKm: String(radiusKm),
          rideCategory,
          driverGenderPreference: preference,
        });
        const response = await fetch(`/api/rides/nearby?${params}`, {
          cache: "no-store",
        });
        const result = await readApiResponse<{ drivers: NearbyDriver[] }>(
          response
        );

        if (requestId !== nearbyRequestId.current) return;
        setNearbyDrivers(result.drivers);
      } catch (rpcError) {
        if (requestId === nearbyRequestId.current) {
          setNearbyDrivers([]);
          setDriversError(
            rpcError instanceof Error
              ? rpcError.message
              : "Could not fetch nearby drivers. Please try again."
          );
        }
      } finally {
        if (requestId === nearbyRequestId.current) {
          setDriversLoading(false);
        }
      }
    },
    [userId]
  );

  // Reverse geocode coordinates into a readable address via OpenStreetMap Nominatim
  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    try {
      const params = new URLSearchParams({
        lat: String(lat),
        lon: String(lng),
        format: "jsonv2",
      });
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?${params.toString()}`
      );
      if (!response.ok) throw new Error("Reverse geocoding failed");
      const data = (await response.json()) as { display_name?: string };
      if (data.display_name) {
        return data.display_name;
      }
    } catch {
      // Fallback to coordinate label if Nominatim rate-limits or fails
    }
    return `Current Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  }, []);

  // Request browser geolocation for passenger's current position
  const requestBrowserLocation = useCallback(
    (applyAsPickup = false) => {
      if (typeof window === "undefined" || !("geolocation" in navigator)) {
        setLocationLoading(false);
        setLocationError(
          "Geolocation is not supported by your browser. Search for a pickup address instead."
        );
        return;
      }

      setLocationLoading(true);
      setLocationError("");

      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const coords: GeoPoint = {
            lat: Number(position.coords.latitude.toFixed(6)),
            lng: Number(position.coords.longitude.toFixed(6)),
          };
          setCurrentLocation(coords);
          setLocationLoading(false);

          if (applyAsPickup || !pickupInitializedFromGps.current) {
            pickupInitializedFromGps.current = true;
            const resolvedName = await reverseGeocode(coords.lat, coords.lng);
            const gpsLocation: MapLocation = {
              name: resolvedName,
              lat: coords.lat,
              lng: coords.lng,
            };
            setPickup(gpsLocation);
            setPickupQuery(resolvedName);
            setPickupSuggestions([]);
          }
        },
        (geoErr) => {
          setLocationLoading(false);
          if (geoErr.code === geoErr.PERMISSION_DENIED) {
            setLocationError(
              "Location access was denied. Enable GPS permissions to center on your live position, or search pickup manually."
            );
          } else if (geoErr.code === geoErr.TIMEOUT) {
            setLocationError(
              "Location request timed out. Showing Lahore map center — you can retry GPS or search manually."
            );
          } else {
            setLocationError(
              "Unable to retrieve your current location. You can still search or pick a location on the map."
            );
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 15000,
        }
      );
    },
    [reverseGeocode]
  );

  // Initialize authenticated passenger session and verify persisted role before calling passenger-only APIs
  useEffect(() => {
    let active = true;
    let currentSessionUserId: string | null = null;

    async function initialise() {
      setAccountLoading(true);
      setAccountError("");
      try {
        const { data, error: authError } = await supabase.auth.getUser();
        if (!active) return;

        if (authError || !data.user) {
          router.replace("/login");
          return;
        }

        currentSessionUserId = data.user.id;
        setUserEmail(data.user.email ?? "");

        const meResponse = await fetch("/api/auth/me", { cache: "no-store" });
        const meResult = await readApiResponse<{
          profile: {
            id: string;
            role: string;
            gender: string | null;
            email: string | null;
          };
        }>(meResponse);
        if (!active) return;

        setAccountRole(meResult.profile.role);
        if (meResult.profile.role !== "passenger") {
          setRidesLoading(false);
          return;
        }

        setUserId(data.user.id);
        const normalizedGender = meResult.profile.gender?.trim().toLowerCase();
        if (normalizedGender === "female" || normalizedGender === "male") {
          setPassengerGender(normalizedGender);
          setDriverGenderPreference(normalizedGender === "female" ? "either" : "male");
        } else {
          setPassengerGender("");
          setDriverGenderPreference("male");
        }

        const results = await Promise.allSettled([
          loadFareConfigs(),
          loadPassengerRides(),
          loadTrustedContacts(),
          loadNotifications(),
        ]);
        if (!active) return;

        const firstFailure = results.find(
          (res): res is PromiseRejectedResult => res.status === "rejected"
        );
        if (firstFailure) {
          setError(
            firstFailure.reason instanceof Error
              ? firstFailure.reason.message
              : "Some passenger dashboard data could not be loaded."
          );
        }
      } catch (initError) {
        if (active) {
          const messageText =
            initError instanceof Error
              ? initError.message
              : "Could not initialize passenger dashboard.";
          setAccountError(messageText);
          setError(messageText);
          setRidesLoading(false);
        }
      } finally {
        if (active) setAccountLoading(false);
      }
    }

    void initialise();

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
  }, [supabase, router, loadFareConfigs, loadPassengerRides, loadTrustedContacts, loadNotifications]);

  // Get passenger's current GPS position on mount (only for authorized passengers)
  useEffect(() => {
    if (accountRole !== "passenger") return;
    const timer = window.setTimeout(() => {
      requestBrowserLocation(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [accountRole, requestBrowserLocation]);

  // Fetch nearby drivers + subscribe to Realtime driver location updates + periodic refresh
  useEffect(() => {
    if (!userId || !selectedCategory) return;

    const initialTimer = window.setTimeout(() => {
      void loadNearbyDrivers(
        driverSearchCenter,
        searchRadiusKm,
        selectedCategory.rideCategory,
        effectiveDriverGenderPreference
      );
    }, 0);

    const channel = supabase
      .channel(`nearby-drivers-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "driver_locations",
        },
        () => {
          void loadNearbyDrivers(
            driverSearchCenter,
            searchRadiusKm,
            selectedCategory.rideCategory,
            effectiveDriverGenderPreference
          );
        }
      )
      .subscribe();

    const interval = window.setInterval(() => {
      void loadNearbyDrivers(
        driverSearchCenter,
        searchRadiusKm,
        selectedCategory.rideCategory,
        effectiveDriverGenderPreference
      );
    }, 15000);

    return () => {
      nearbyRequestId.current += 1;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [
    supabase,
    userId,
    driverSearchCenter,
    searchRadiusKm,
    selectedCategory,
    effectiveDriverGenderPreference,
    loadNearbyDrivers,
  ]);

  // Subscribe to Realtime updates for this passenger's bookings
  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`passenger-rides-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "rides",
          filter: `passenger_id=eq.${userId}`,
        },
        (payload) => {
          const updatedRow = payload.new as RideRecord | undefined;
          if (!updatedRow || !updatedRow.id) {
            void loadPassengerRides();
            return;
          }

          setRides((prev) => {
            const exists = prev.some((item) => item.id === updatedRow.id);
            const next = exists
              ? prev.map((item) =>
                  item.id === updatedRow.id ? updatedRow : item
                )
              : [updatedRow, ...prev];
            return next.sort(
              (a, b) =>
                Date.parse(b.created_at) - Date.parse(a.created_at)
            );
          });

          if (updatedRow.driver_id) {
            void loadDriverDetailsForRides([updatedRow]);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, userId, loadPassengerRides, loadDriverDetailsForRides]);

  // Load Ride PIN, safety alerts, & share state for active ride + Realtime safety/notifications
  useEffect(() => {
    if (!userId) return;

    const notifChannel = supabase
      .channel(`passenger-notifications-${userId}`)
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
      void supabase.removeChannel(notifChannel);
    };
  }, [supabase, userId, loadNotifications]);

  useEffect(() => {
    if (!activeRide?.id) {
      const clearTimer = window.setTimeout(() => {
        setRidePin(null);
        setShareUrl("");
        setShareRideId("");
        setShareExpiresAt("");
        setSafetyAlerts([]);
        // setSosConfirmedMessage(""); (SOS temporarily disabled for university evaluation)
      }, 0);
      return () => window.clearTimeout(clearTimer);
    }

    const activeRideId = activeRide.id;
    let cancelled = false;

    async function loadActiveSafety(includePin = true) {
      try {
        const pinStorageKey = `trustgo-ride-pin-${activeRideId}`;
        let cachedPin: { pinCode: string; verifiedAt: string | null } | null = null;
        if (includePin && typeof window !== "undefined") {
          try {
            const raw = window.sessionStorage.getItem(pinStorageKey);
            if (raw) {
              const parsed = JSON.parse(raw) as {
                pinCode?: unknown;
                verifiedAt?: unknown;
              };
              if (
                typeof parsed.pinCode === "string" &&
                /^[0-9]{4}$/.test(parsed.pinCode)
              ) {
                cachedPin = {
                  pinCode: parsed.pinCode,
                  verifiedAt:
                    typeof parsed.verifiedAt === "string"
                      ? parsed.verifiedAt
                      : null,
                };
              }
            }
          } catch {
            cachedPin = null;
          }
        }

        if (includePin && !cancelled) {
          setRidePinError(false);
        }
        if (cachedPin && !cancelled) {
          setRidePin(cachedPin);
        } else if (includePin && !cancelled) {
          setRidePin(null);
        }

        const shouldFetchPin =
          includePin &&
          !cachedPin &&
          (activeRide?.status === "pending" || activeRide?.status === "accepted");

        const [pinRes, alertsRes] = await Promise.all([
          shouldFetchPin
            ? fetch(`/api/rides/pin?rideId=${encodeURIComponent(activeRideId)}`, {
                cache: "no-store",
              })
            : Promise.resolve(null),
          fetch(
            `/api/safety/monitor?rideId=${encodeURIComponent(activeRideId)}`,
            { cache: "no-store" }
          ),
        ]);
        if (pinRes && !pinRes.ok) {
          await readApiResponse(pinRes);
          throw new Error("Ride PIN could not be loaded.");
        }
        if (pinRes?.ok) {
          const pinData = await readApiResponse<{
            pinCode: string;
            verifiedAt: string | null;
          }>(pinRes);
          if (typeof window !== "undefined") {
            try {
              window.sessionStorage.setItem(pinStorageKey, JSON.stringify(pinData));
            } catch {
              // Ignore storage quota errors
            }
          }
          if (!cancelled) {
            setRidePin(pinData);
            setRidePinError(false);
          }
        }
        if (alertsRes.ok) {
          const alertData = await readApiResponse<{
            alerts: Array<{
              id: string;
              alert_type: string;
              severity: string;
              details: string;
              created_at: string;
            }>;
          }>(alertsRes);
          if (!cancelled) setSafetyAlerts(alertData.alerts);
        }
      } catch (loadError) {
        if (includePin && !cancelled) {
          setRidePinError(true);
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Ride PIN could not be loaded."
          );
        }
      }
    }

    void loadActiveSafety();

    const alertChannel = supabase
      .channel(`ride-safety-${activeRideId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "safety_alerts",
          filter: `ride_id=eq.${activeRideId}`,
        },
        () => { void loadActiveSafety(false); }
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(alertChannel);
    };
  }, [supabase, activeRide?.id, activeRide?.status]);

  // Search pickup or destination via OpenStreetMap Nominatim
  async function searchLocation(kind: "pickup" | "destination") {
    const query =
      kind === "pickup" ? pickupQuery.trim() : destinationQuery.trim();

    setError("");
    setMessage("");

    if (!query) {
      setError(`Enter a ${kind} location first.`);
      return;
    }

    setSearching(kind);

    const control =
      kind === "pickup" ? pickupSuggestionControl : destinationSuggestionControl;
    control.cancel();
    const requestId = control.requestIdRef.current;

    try {
      const results = await fetchLocationResults(query);
      if (control.requestIdRef.current !== requestId) return;
      if (!results.length) {
        throw new Error(
          "Location not found in the Lahore area. Try a nearby landmark or click directly on the map."
        );
      }

      if (results.length === 1) {
        applySearchResult(kind, results[0]);
      } else if (kind === "pickup") {
        setPickupSuggestions(results);
      } else {
        setDestinationSuggestions(results);
      }
    } catch (err) {
      if (control.requestIdRef.current === requestId) {
        setError(
          err instanceof Error ? err.message : "Could not find this location."
        );
      }
    } finally {
      setSearching("");
    }
  }

  function applySearchResult(kind: "pickup" | "destination", result: GeoResult) {
    const location: MapLocation = {
      name: result.display_name,
      lat: Number(result.lat),
      lng: Number(result.lon),
    };

    if (kind === "pickup") {
      lastAppliedPickupQuery.current = result.display_name;
      pickupSuggestionControl.cancel();
      setPickup(location);
      setPickupQuery(result.display_name);
      setPickupSuggestions([]);
    } else {
      lastAppliedDestinationQuery.current = result.display_name;
      destinationSuggestionControl.cancel();
      setDestination(location);
      setDestinationQuery(result.display_name);
      setDestinationSuggestions([]);
    }
  }

  // Handle clicking on the map to choose pickup or destination
  async function handleMapSelect(
    kind: "pickup" | "destination",
    lat: number,
    lng: number
  ) {
    setMapSelectionMode("none");
    setError("");
    const address = await reverseGeocode(lat, lng);
    const chosen: MapLocation = {
      name: address,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    };

    if (kind === "pickup") {
      lastAppliedPickupQuery.current = address;
      pickupSuggestionControl.cancel();
      setPickup(chosen);
      setPickupQuery(address);
      setPickupSuggestions([]);
    } else {
      lastAppliedDestinationQuery.current = address;
      destinationSuggestionControl.cancel();
      setDestination(chosen);
      setDestinationQuery(address);
      setDestinationSuggestions([]);
    }
  }

  // Compute road route, distance (km), and duration whenever pickup or destination changes
  useEffect(() => {
    if (!destination) return;

    const selectedDestination = destination;
    let cancelled = false;
    const controller = new AbortController();

    async function loadRoute() {
      setRouting(true);
      setError("");
      setDistanceKm(null);
      setJourneyMinutes(null);
      setRouteCoordinates([]);

      try {
        const url =
          `https://router.project-osrm.org/route/v1/driving/` +
          `${pickup.lng},${pickup.lat};` +
          `${selectedDestination.lng},${selectedDestination.lat}` +
          "?overview=full&geometries=geojson";

        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error("OSRM route service unavailable.");
        }

        const result = (await response.json()) as {
          code?: string;
          routes?: Array<{
            distance: number;
            duration: number;
            geometry: { coordinates: [number, number][] };
          }>;
        };
        const route = result.routes?.[0];
        if (
          result.code !== "Ok" ||
          !route ||
          !Number.isFinite(route.distance) ||
          route.distance <= 0 ||
          !Number.isFinite(route.duration) ||
          route.duration <= 0 ||
          !route.geometry?.coordinates?.length
        ) {
          throw new Error("No driving route was found.");
        }

        if (cancelled) return;

        const coordinates: [number, number][] = route.geometry.coordinates.map(
          (point) => [point[1], point[0]]
        );

        setRouteCoordinates(coordinates);
        setDistanceKm(Number((route.distance / 1000).toFixed(2)));
        setJourneyMinutes(Math.max(1, Math.ceil(route.duration / 60)));
      } catch {
        if (cancelled) return;
        setError("Could not calculate the road route. Please try again.");
      } finally {
        if (!cancelled) {
          setRouting(false);
        }
      }
    }

    void loadRoute();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [pickup, destination]);

  // Save booking through trusted backend endpoint (verified & persisted in Supabase)
  async function handleBooking() {
    if (bookingInProgress.current) return;
    setError("");
    setMessage("");

    if (!userId) {
      setError("Your session is not ready. Please sign in again.");
      return;
    }

    if (!destination) {
      setError("Please select a destination before booking.");
      return;
    }

    if (routing || distanceKm === null) {
      setError("A road route is required before booking. Please try again.");
      return;
    }

    if (!pricingConfigReady) {
      setError("Current fare configuration is unavailable. Please try again later.");
      return;
    }
    if (!selectedCategory) {
      setError("Current ride pricing is unavailable. Please try again later.");
      return;
    }

    if (passengerGender !== "female" && passengerGender !== "male") {
      setError(
        "Select your gender (Female or Male) before booking so TrustGO can enforce driver matching rules."
      );
      return;
    }

    const straightKm = haversineDistanceKm(
      pickup.lat,
      pickup.lng,
      destination.lat,
      destination.lng
    );
    if (straightKm < 0.05) {
      setError("Pickup and destination must be at least 50 meters apart.");
      return;
    }

    bookingInProgress.current = true;
    setBooking(true);

    try {
      const parsedProposedFare = Number(customProposedFare);
      const response = await fetch("/api/rides/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pickup,
          destination,
          rideCategory: selectedCategory.rideCategory,
          driverGenderPreference: effectiveDriverGenderPreference,
          paymentMethod,
          ...(customProposedFare.trim() &&
          Number.isFinite(parsedProposedFare) &&
          parsedProposedFare > 0
            ? { proposedFare: parsedProposedFare }
            : {}),
        }),
      });

      const payload = await readApiResponse<{ booking: RideRecord }>(response);
      const confirmed = payload.booking;
      if (confirmed.distance_km !== null) {
        setDistanceKm(confirmed.distance_km);
      }
      if (confirmed.estimated_duration_minutes !== null) {
        setJourneyMinutes(confirmed.estimated_duration_minutes);
      }
      if (confirmed.base_fare !== null) {
        setCategories((prev) =>
          prev.map((category) =>
            category.rideCategory === confirmed.ride_category
              ? {
                  ...category,
                  baseFare: confirmed.base_fare ?? category.baseFare,
                  ratePerKm: confirmed.rate_per_km,
                }
              : category
          )
        );
      }
      setRides((prev) => [
        confirmed,
        ...prev.filter((item) => item.id !== confirmed.id),
      ]);
      setMessage(
        `Ride booked. Final estimated fare: ${formatCurrencyPkr(
          confirmed.final_fare ?? confirmed.estimated_fare
        )}. Booking ID: ${confirmed.id}`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? `Booking failed: ${err.message}`
          : "Booking failed. Please try again."
      );
    } finally {
      bookingInProgress.current = false;
      setBooking(false);
    }
  }

  async function handleCancelRide(rideId: string) {
    setError("");
    setMessage("");
    setCancellingId(rideId);

    try {
      const response = await fetch("/api/rides/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId }),
      });
      const { booking: updated } = await readApiResponse<{
        booking: RideRecord;
      }>(response);
      setRides((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      setMessage(`Booking ${updated.id} has been cancelled.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to cancel booking."
      );
    } finally {
      setCancellingId(null);
    }
  }

  async function handleSavePassengerGender(nextGender: "female" | "male") {
    setSavingGender(true);
    setError("");
    try {
      const response = await fetch("/api/passenger/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gender: nextGender }),
      });
      await readApiResponse<{ profile: { id: string; gender: string } }>(response);
      setPassengerGender(nextGender);
      if (nextGender !== "female") {
        setDriverGenderPreference("male");
      } else {
        setDriverGenderPreference("either");
      }
    } catch (genderError) {
      setError(
        genderError instanceof Error
          ? genderError.message
          : "Could not save your gender preference."
      );
    } finally {
      setSavingGender(false);
    }
  }

  async function handleRegenerateRidePin() {
    if (!activeRide) return;
    setError("");
    try {
      const response = await fetch("/api/rides/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId: activeRide.id }),
      });
      const pinData = await readApiResponse<{
        pinCode: string;
        verifiedAt: string | null;
      }>(response);
      if (typeof window !== "undefined") {
        try {
          window.sessionStorage.setItem(
            `trustgo-ride-pin-${activeRide.id}`,
            JSON.stringify(pinData)
          );
        } catch {
          // Ignore storage quota errors
        }
      }
      setRidePin(pinData);
      setRidePinError(false);
      setMessage("A new 4-digit Ride PIN has been generated.");
    } catch (pinError) {
      setRidePinError(true);
      setError(
        pinError instanceof Error
          ? pinError.message
          : "Ride PIN could not be regenerated."
      );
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
  async function handleTriggerSos() {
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
            ...(currentLocation
              ? { lat: currentLocation.lat, lng: currentLocation.lng }
              : {}),
            notes: sosNotes,
          }),
        });
        return {
          response,
          result: await readApiResponse<{
            confirmed: boolean;
            notificationDelivered: boolean;
          }>(response),
        };
      };

      let result: { confirmed: boolean; notificationDelivered: boolean };
      try {
        ({ result } = await sendSos(activeRide?.id));
      } catch (firstErr) {
        if (
          activeRide?.id &&
          firstErr instanceof Error &&
          firstErr.message.toLowerCase().includes("not found")
        ) {
          ({ result } = await sendSos(undefined));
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
          : "SOS could not be recorded. Call emergency services directly."
      );
    } finally {
      setSosBusy(false);
    }
  }
  */

  async function handleConfirmRideCompletion() {
    if (!activeRide?.id) return;
    setCompletionBusy(true);
    setCompletionMessage("");
    try {
      const response = await fetch("/api/rides/completion-confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId: activeRide.id }),
      });
      await readApiResponse<{ completion: unknown }>(response);
      setCompletionMessage("Arrival confirmed. This ride is now complete.");
      await loadPassengerRides();
      await loadNotifications();
    } catch (err) {
      setCompletionMessage(
        err instanceof Error
          ? err.message
          : "There is no pending arrival request for this ride."
      );
    } finally {
      setCompletionBusy(false);
    }
  }

  async function handleDisputeRideCompletion() {
    if (!activeRide?.id) return;
    setCompletionBusy(true);
    setCompletionMessage("");
    try {
      const response = await fetch("/api/rides/completion-dispute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rideId: activeRide.id,
          reason: "Passenger disputed arrival completion request.",
        }),
      });
      await readApiResponse<{ dispute: unknown }>(response);
      setCompletionMessage("Arrival dispute submitted for TrustGO administrator review.");
      await loadPassengerRides();
      await loadNotifications();
    } catch (err) {
      setCompletionMessage(
        err instanceof Error
          ? err.message
          : "There is no pending arrival request to dispute."
      );
    } finally {
      setCompletionBusy(false);
    }
  }

  async function handleShareJourney() {
    if (!activeRide) return;
    setError("");
    setSharingRide(true);
    try {
      const response = await fetch("/api/rides/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId: activeRide.id }),
      });
      const result = await readApiResponse<{
        shareToken: string;
        expiresAt: string;
      }>(response);
      const url = `${window.location.origin}/share/${result.shareToken}`;
      setShareUrl(url);
      setShareRideId(activeRide.id);
      setShareExpiresAt(result.expiresAt);
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(url);
      }
      setMessage("Live journey share link is ready.");
    } catch (shareError) {
      setError(
        shareError instanceof Error
          ? shareError.message
          : "Could not create live share link."
      );
    } finally {
      setSharingRide(false);
    }
  }

  async function handleRevokeJourneyShare() {
    if (!activeRide) return;
    setError("");
    setRevokingShare(true);
    try {
      const response = await fetch("/api/rides/share", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rideId: activeRide.id }),
      });
      await readApiResponse(response);
      setShareUrl("");
      setShareRideId("");
      setShareExpiresAt("");
      setMessage("Live journey share link revoked.");
    } catch (revokeError) {
      setError(
        revokeError instanceof Error
          ? revokeError.message
          : "Could not revoke the live share link."
      );
    } finally {
      setRevokingShare(false);
    }
  }

  async function handleAddTrustedContact(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSavingContact(true);
    try {
      const response = await fetch("/api/passenger/trusted-contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: contactName,
          phone: contactPhone,
          relationship: contactRelation,
        }),
      });
      await readApiResponse<{ contact: unknown }>(response);
      setContactName("");
      setContactPhone("");
      setContactRelation("");
      setMessage("Trusted emergency contact saved.");
      await loadTrustedContacts();
    } catch (contactError) {
      setError(
        contactError instanceof Error
          ? contactError.message
          : "Could not save trusted contact."
      );
    } finally {
      setSavingContact(false);
    }
  }

  async function handleRemoveTrustedContact(id: string) {
    setError("");
    try {
      const response = await fetch(
        `/api/passenger/trusted-contacts?id=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
      await readApiResponse<{ deletedId: string }>(response);
      setTrustedContacts((prev) => prev.filter((item) => item.id !== id));
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "Could not remove trusted contact."
      );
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
    setError("");
    const { error: logoutError } = await supabase.auth.signOut();
    if (logoutError) {
      setError("Could not sign out. Please try again.");
      return;
    }
    router.replace("/login");
  }

  const activeDriver = activeRide
    ? assignedDriversByRide[activeRide.id] ?? null
    : null;

  if (accountLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7FAF9] text-[#010202]">
        <p className="text-sm font-semibold text-[#52645F]">
          Loading Passenger Dashboard...
        </p>
      </main>
    );
  }

  if (accountRole !== "passenger") {
    const portalHref =
      accountRole === "driver"
        ? "/driver"
        : accountRole === "admin"
          ? "/admin"
          : "/login";
    const portalLabel =
      accountRole === "driver"
        ? "Go to Driver Portal"
        : accountRole === "admin"
          ? "Go to Admin Dashboard"
          : "Back to Login";

    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7FAF9] px-4 text-[#010202]">
        <div className="w-full max-w-md rounded-2xl border border-[#E2EAEC] bg-white p-6 text-center shadow-sm">
          <p className="text-xs font-bold uppercase tracking-widest text-[#1B554B]">
            TrustGO Role Protection
          </p>
          <h1 className="mt-2 text-xl font-extrabold">
            Passenger Dashboard Access
          </h1>
          <p role="alert" className="mt-2 text-sm leading-6 text-[#52645F]">
            {accountError ||
              `Only passenger accounts can book rides here. Your signed-in account is registered as "${accountRole ?? "unknown"}".`}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link
              href={portalHref}
              className="rounded-xl bg-[#1B554B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#123F37]"
            >
              {portalLabel}
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-[#D7E3E5] px-4 py-2.5 text-sm font-semibold text-[#1B554B] hover:bg-[#F1F8F7]"
            >
              Log out
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7FAF9] text-[#010202] md:flex">
      <aside className="tg-mobile-nav tg-passenger-sidebar fixed inset-x-0 bottom-0 z-40 shrink-0 border-t border-slate-200 bg-white/95 p-2 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] backdrop-blur md:sticky md:top-0 md:flex md:h-screen md:w-64 md:flex-col md:border-r md:border-t-0 md:border-white/10 md:bg-[#0B1220] md:p-5 md:text-white md:shadow-xl">
        <div className="hidden md:block">
          <Link href="/" className="text-2xl font-extrabold tracking-tight md:text-white">
            Trust<span className="text-[#1B554B] md:text-[#24B491]">GO</span>
          </Link>
          <p className="mt-1 text-xs text-[#687A75]">
            Safer Rides. Brighter Journeys.
          </p>
          {userEmail && (
            <p className="mt-3 truncate rounded-lg bg-[#F1F8F7] px-3 py-1.5 text-xs font-medium text-[#1B554B] md:bg-white/10 md:text-white/75">
              {userEmail}
            </p>
          )}
        </div>

        <nav aria-label="Passenger navigation" className="grid grid-cols-6 gap-0.5 md:mt-8 md:flex md:flex-col md:gap-2">
          <Link href="/passenger" aria-current="page" className="tg-nav-link flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-[9px] font-semibold md:min-h-12 md:flex-row md:justify-start md:gap-3 md:px-4 md:text-sm"><PortalIcon name="map-pin" className="h-5 w-5" /><span>Book ride</span></Link>
          <Link href="/passenger/rides" className="tg-nav-link flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-[9px] font-semibold md:min-h-12 md:flex-row md:justify-start md:gap-3 md:px-4 md:text-sm"><PortalIcon name="history" className="h-5 w-5" /><span>My rides</span></Link>
          <a href="#safety-center" className="tg-nav-link flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-[9px] font-semibold md:min-h-12 md:flex-row md:justify-start md:gap-3 md:px-4 md:text-sm"><PortalIcon name="shield" className="h-5 w-5" /><span>Safety</span></a>
          <a href="#trusted-contacts" className="tg-nav-link flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-[9px] font-semibold md:min-h-12 md:flex-row md:justify-start md:gap-3 md:px-4 md:text-sm"><PortalIcon name="users" className="h-5 w-5" /><span>Contacts</span></a>
          <a href="#passenger-profile" className="tg-nav-link flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-[9px] font-semibold md:min-h-12 md:flex-row md:justify-start md:gap-3 md:px-4 md:text-sm"><PortalIcon name="user" className="h-5 w-5" /><span>Profile</span></a>
          <button type="button" onClick={handleLogout} className="tg-nav-link flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-[9px] font-semibold md:hidden"><PortalIcon name="logout" className="h-5 w-5" /><span>Log out</span></button>
        </nav>

        <div className="mt-auto hidden rounded-2xl bg-[#E7F7F2] p-4 md:block">
          <p className="text-sm font-bold text-[#010202]">Your safety matters</p>
          <p className="mt-1 text-xs leading-5 text-[#52645F]">
            Live GPS nearby drivers, transparent fares, and verified ride tracking.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="mt-4 hidden w-full rounded-xl border border-[#D7E3E5] px-4 py-2.5 text-left text-sm font-semibold text-[#1B554B] transition hover:border-[#1B554B] hover:bg-[#F7FAF9] md:block"
        >
          Log out
        </button>
      </aside>

      <main className="min-w-0 flex-1 px-4 pb-24 pt-4 sm:px-6 sm:pt-6 md:pb-8 lg:px-8 lg:pt-8">
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#1B554B]">
              Passenger Dashboard
            </p>
            <h1 className="mt-1 text-2xl font-extrabold sm:text-3xl">
              Book your ride
            </h1>
            <p className="mt-1 text-sm text-[#52645F]">
              View nearby online drivers in real time, compare distance-based fares, and track your booking live.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => requestBrowserLocation(true)}
              disabled={locationLoading}
              className="rounded-xl border border-[#CDEFE5] bg-white px-4 py-2.5 text-xs font-semibold text-[#1B554B] shadow-sm transition hover:bg-[#E7F7F2] disabled:opacity-60"
            >
              {locationLoading ? "Locating GPS..." : "📍 Use my current location"}
            </button>

            <Link
              href="/passenger/rides"
              className="rounded-xl bg-[#1B554B] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#123F37]"
            >
              View Booking History
            </Link>
            <a href="#notifications" className="relative inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#E2EAEC] bg-white px-3 py-2 text-xs font-semibold text-[#1B554B] shadow-sm transition hover:border-[#74AEED]">
              <span aria-hidden="true" className="grid h-6 w-6 place-items-center rounded-lg bg-[#EAF3FE] text-[#2465A8]">N</span>
              <span className="hidden sm:inline">Notifications</span>
              {notifications.some((notification) => !notification.is_read) && <span aria-label="Unread notifications" className="h-2 w-2 rounded-full bg-[#24B491]" />}
            </a>
            {userEmail && <div className="hidden max-w-44 items-center gap-2 rounded-xl border border-[#E2EAEC] bg-white px-3 py-2 sm:flex"><span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#E7F7F2] text-xs font-bold text-[#1B554B]">{userEmail.slice(0, 1).toUpperCase()}</span><span className="truncate text-xs font-semibold text-[#455559]">{userEmail}</span></div>}
          </div>
        </header>

        {locationError && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800"
          >
            {locationError}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 break-words rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {message && (
          <div
            role="status"
            className="mb-4 break-words rounded-xl border border-[#B7E9DC] bg-[#E7F7F2] p-4 text-sm font-medium text-[#123F37]"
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
            onClick={() => void handleTriggerSos()}
            disabled={sosBusy}
            className="rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {sosBusy ? "Sending SOS..." : "Send SOS"}
          </button>
        </section>
        */}

        {/* Active Ride Live Tracker */}
        {activeRide && (
          <section className="mb-6 rounded-2xl border border-[#B7E9DC] bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#1B554B]">
                  Live Booking Status
                </p>
                <h2 className="mt-0.5 text-lg font-extrabold">
                  {activeRide.ride_category || activeRide.ride_type} •{" "}
                  {formatCurrencyPkr(
                    activeRide.final_fare ?? activeRide.estimated_fare
                  )}
                </h2>
                <p className="mt-0.5 text-xs text-[#687A75]">
                  Booking ID: <span className="font-mono">{activeRide.id}</span>
                </p>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${getStatusBadgeClasses(
                    activeRide.status
                  )}`}
                >
                  {getStatusLabel(activeRide.status)}
                </span>

                {(activeRide.status === "pending" ||
                  activeRide.status === "accepted") && (
                  <button
                    type="button"
                    onClick={() => handleCancelRide(activeRide.id)}
                    disabled={cancellingId === activeRide.id}
                    className="rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                  >
                    {cancellingId === activeRide.id
                      ? "Cancelling..."
                      : "Cancel ride"}
                  </button>
                )}
              </div>
            </div>

            {/* Lifecycle Progress Steps */}
            <div className="mt-4 grid grid-cols-4 gap-2 text-center text-xs font-semibold">
              {[
                { key: "pending", label: "Pending" },
                { key: "accepted", label: "Accepted" },
                { key: "ongoing", label: "Ongoing" },
                { key: "completed", label: "Completed" },
              ].map((step, index) => {
                const order = ["pending", "accepted", "ongoing", "completed"];
                const currentIndex = order.indexOf(activeRide.status);
                const reached = currentIndex >= index;
                return (
                  <div
                    key={step.key}
                    className={`rounded-xl border px-2 py-2 ${
                      reached
                        ? "border-[#1B554B] bg-[#E7F7F2] text-[#1B554B]"
                        : "border-[#e6efeb] bg-[#F7FAF9] text-[#8aa099]"
                    }`}
                  >
                    {step.label}
                  </div>
                );
              })}
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5 rounded-xl bg-[#F7FAF9] p-3.5 text-sm">
                <p className="break-words">
                  <span className="font-semibold text-[#1B554B]">Pickup:</span>{" "}
                  {activeRide.pickup_address}
                </p>
                <p className="break-words">
                  <span className="font-semibold text-rose-600">
                    Destination:
                  </span>{" "}
                  {activeRide.destination_address}
                </p>
                <p className="text-xs text-[#52645F]">
                  Distance:{" "}
                  {activeRide.distance_km != null
                    ? `${activeRide.distance_km} km`
                    : "—"}{" "}
                  • Est. duration:{" "}
                  {activeRide.estimated_duration_minutes != null
                    ? `${activeRide.estimated_duration_minutes} min`
                    : "—"}{" "}
                  • Payment:{" "}
                  <span className="uppercase">
                    {activeRide.payment_method || "cash"}
                  </span>{" "}
                  ({activeRide.payment_status || "pending"})
                </p>
              </div>

              <div className="rounded-xl bg-[#F7FAF9] p-3.5 text-sm">
                {activeRide.driver_id ? (
                  activeDriver ? (
                    <div className="space-y-1">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#1B554B]">
                        Assigned Driver
                      </p>
                      <p className="font-bold">
                        {activeDriver.full_name}
                        {activeDriver.gender
                          ? ` (${activeDriver.gender})`
                          : ""}
                      </p>
                      <p className="text-xs text-[#52645F]">
                        Phone:{" "}
                        {sanitizePhoneForDisplay(activeDriver.phone) ??
                          "Unavailable"}
                      </p>
                      <p className="text-xs text-[#52645F]">
                        Vehicle:{" "}
                        {[
                          activeDriver.vehicle_type,
                          activeDriver.color,
                          activeDriver.make,
                          activeDriver.model,
                        ]
                          .filter(Boolean)
                          .join(" • ") || "Vehicle details unavailable"}
                        {activeDriver.registration_number
                          ? ` (${activeDriver.registration_number})`
                          : ""}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-[#52645F]">
                      Driver assigned! Loading driver and vehicle details...
                    </p>
                  )
                ) : (
                  <div className="space-y-1">
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-700">
                      Waiting for Driver Acceptance
                    </p>
                    <p className="text-xs leading-5 text-[#52645F]">
                      Your booking request is live in Supabase. Nearby online drivers can accept it on their dashboard, and your status will update automatically.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Two-Way Fare Negotiation */}
            {(activeRide.status === "pending" ||
              activeRide.status === "accepted") && (
              <FareNegotiationPanel
                rideId={activeRide.id}
                role="passenger"
                estimatedFare={activeRide.estimated_fare}
                finalFare={activeRide.final_fare}
                agreedFare={activeRide.agreed_fare}
                fareLockedAt={activeRide.fare_locked_at}
                rideStatus={activeRide.status}
                onFareUpdated={() => void loadPassengerRides()}
              />
            )}

            {/* Live Photo Identity Verification (renders when either participant is female) */}
            {activeRide.status === "accepted" && activeRide.driver_id && (
              <div className="mt-4">
                <LivePhotoVerificationCard
                  rideId={activeRide.id}
                  role="passenger"
                  onRideCancelled={() => {
                    void loadPassengerRides();
                    void loadNotifications();
                  }}
                />
              </div>
            )}

            {activeRide.status === "ongoing" && (
              <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="text-sm font-bold text-emerald-900">Ride arrival confirmation</p>
                <p className="mt-1 text-xs text-emerald-800">
                  Confirm only after your driver has reached the destination and requested completion.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConfirmRideCompletion()}
                    disabled={completionBusy}
                    className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {completionBusy ? "Confirming..." : "Confirm arrival"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDisputeRideCompletion()}
                    disabled={completionBusy}
                    className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                  >
                    Dispute arrival
                  </button>
                </div>
                {completionMessage && (
                  <p role="status" className="mt-2 text-xs font-semibold text-emerald-900">
                    {completionMessage}
                  </p>
                )}
              </div>
            )}

            {/* Active Ride Safety Toolkit: Ride PIN, Live Sharing, & Alerts (SOS temporarily disabled) */}
            <div id="safety-center" className="mt-4 scroll-mt-6 grid gap-4 rounded-xl border border-[#E2EAEC] bg-[#F7FAF9] p-4 md:grid-cols-2">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#cde5dc] bg-white p-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#1B554B]">
                      Ride Start PIN
                    </p>
                    <p className="text-xs text-[#52645F]">
                      Share this 4-digit PIN with your driver before starting.
                    </p>
                  </div>
                  <div className="text-right">
                    {ridePin ? (
                      <span className="font-mono text-2xl font-extrabold tracking-widest text-[#010202]">
                        {ridePin.pinCode}
                      </span>
                    ) : ridePinError &&
                      (activeRide.status === "pending" ||
                        activeRide.status === "accepted") ? (
                      <span className="text-xs font-semibold text-red-600">
                        PIN unavailable
                      </span>
                    ) : (
                      <span className="font-mono text-2xl font-extrabold tracking-widest text-[#010202]">
                        ••••
                      </span>
                    )}
                    {ridePin?.verifiedAt ? (
                      <p className="text-[11px] font-semibold text-emerald-700">
                        Verified
                      </p>
                    ) : (
                      (activeRide.status === "pending" ||
                        activeRide.status === "accepted") && (
                        <button
                          type="button"
                          onClick={() => void handleRegenerateRidePin()}
                          className="mt-0.5 block text-[11px] font-semibold text-[#078879] underline"
                        >
                          Regenerate PIN
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleShareJourney()}
                    disabled={sharingRide}
                    className="rounded-xl border border-[#1B554B] bg-white px-3.5 py-2 text-xs font-bold text-[#1B554B] transition hover:bg-[#E7F7F2] disabled:opacity-50"
                  >
                    {sharingRide ? "Generating link..." : "Share Live Journey"}
                  </button>
                  {shareUrl && shareRideId === activeRide.id && (
                    <div className="flex flex-col gap-1">
                      <a
                        href={shareUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all text-xs font-semibold text-[#1B554B] underline"
                      >
                        {shareUrl}
                      </a>
                      <p className="text-[11px] text-[#52645F]">
                        Expires {new Date(shareExpiresAt).toLocaleString()}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleRevokeJourneyShare()}
                        disabled={revokingShare}
                        className="self-start text-xs font-semibold text-red-700 underline disabled:opacity-50"
                      >
                        {revokingShare ? "Revoking..." : "Revoke link"}
                      </button>
                    </div>
                  )}
                </div>
              </div>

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
              <div className="space-y-2.5 rounded-xl border border-red-200 bg-red-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-red-700">
                    Emergency SOS
                  </p>
                  <span className="text-[11px] text-red-700">
                    Notifies TrustGO safety team
                  </span>
                </div>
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
                    onClick={() => void handleTriggerSos()}
                    disabled={sosBusy}
                    className="rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-50"
                  >
                    {sosBusy ? "Sending SOS..." : "SOS Emergency"}
                  </button>
                </div>
                {sosConfirmedMessage && (
                  <p role="status" className="text-xs font-semibold text-red-800">
                    {sosConfirmedMessage}
                  </p>
                )}
              </div>
              */}

              {safetyAlerts.length > 0 && (
                <div className="space-y-1.5 md:col-span-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                    Route & Stop Monitoring Alerts ({safetyAlerts.length})
                  </p>
                  {safetyAlerts.slice(0, 3).map((alert) => (
                    <div
                      key={alert.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                    >
                      <span>
                        <span className="font-bold uppercase">
                          {alert.alert_type.replaceAll("_", " ")}:
                        </span>{" "}
                        {formatSafetyAlertDetails(alert.details)}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-amber-800">
                        {new Date(alert.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(21rem,0.78fr)_minmax(0,1.55fr)]">
          {/* Left column: Booking controls */}
          <section className="order-2 space-y-4 xl:order-1 xl:sticky xl:top-5 xl:max-h-[calc(100vh-2.5rem)] xl:overflow-y-auto xl:overscroll-contain xl:pr-1">
            {/* Pickup & Destination Card */}
            <div className="rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold">1. Journey locations</h2>
                <div className="flex gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setMapSelectionMode((prev) =>
                        prev === "pickup" ? "none" : "pickup"
                      )
                    }
                    className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                      mapSelectionMode === "pickup"
                        ? "border-[#1B554B] bg-[#1B554B] text-white"
                        : "border-[#D7E3E5] text-[#1B554B] hover:bg-[#F1F8F7]"
                    }`}
                  >
                    {mapSelectionMode === "pickup"
                      ? "Click map for pickup..."
                      : "Pick pickup on map"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setMapSelectionMode((prev) =>
                        prev === "destination" ? "none" : "destination"
                      )
                    }
                    className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                      mapSelectionMode === "destination"
                        ? "border-rose-600 bg-rose-600 text-white"
                        : "border-[#D7E3E5] text-[#1B554B] hover:bg-[#F1F8F7]"
                    }`}
                  >
                    {mapSelectionMode === "destination"
                      ? "Click map for destination..."
                      : "Pick drop on map"}
                  </button>
                </div>
              </div>

              {/* Pickup Search */}
              <label
                htmlFor="pickup-input"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#1B554B]"
              >
                Pickup location
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="pickup-input"
                  value={pickupQuery}
                  onChange={(event) => setPickupQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void searchLocation("pickup");
                    }
                  }}
                  placeholder="Search pickup in Lahore"
                  className="min-w-0 flex-1 rounded-xl border border-[#D7E3E5] bg-white px-4 py-2.5 text-sm outline-none focus:border-[#1B554B]"
                />
                <button
                  type="button"
                  onClick={() => searchLocation("pickup")}
                  disabled={searching !== ""}
                  className="rounded-xl bg-[#F1F8F7] px-4 py-2.5 text-sm font-semibold text-[#1B554B] transition hover:bg-[#E7F7F2] disabled:opacity-50"
                >
                  {searching === "pickup" ? "Searching..." : "Find pickup"}
                </button>
              </div>

              {pickupSuggestions.length > 0 && (
                <ul className="mt-2 divide-y divide-[#eef5f2] overflow-hidden rounded-xl border border-[#D7E3E5] bg-white text-xs">
                  {pickupSuggestions.map((item) => (
                    <li key={item.place_id}>
                      <button
                        type="button"
                        onClick={() => applySearchResult("pickup", item)}
                        className="w-full px-3 py-2 text-left hover:bg-[#F1F8F7]"
                      >
                        {item.display_name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <p className="mb-4 mt-1.5 break-words text-xs text-[#687A75]">
                Selected pickup: <span className="font-medium text-[#010202]">{pickup.name}</span>
              </p>

              {/* Destination Search */}
              <label
                htmlFor="destination-input"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#1B554B]"
              >
                Destination
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="destination-input"
                  value={destinationQuery}
                  onChange={(event) => setDestinationQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void searchLocation("destination");
                    }
                  }}
                  placeholder="e.g. Packages Mall, Gulberg, Lahore"
                  className="min-w-0 flex-1 rounded-xl border border-[#D7E3E5] bg-white px-4 py-2.5 text-sm outline-none focus:border-[#1B554B]"
                />
                <button
                  type="button"
                  onClick={() => searchLocation("destination")}
                  disabled={searching !== ""}
                  className="rounded-xl bg-[#1B554B] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#123F37] disabled:opacity-50"
                >
                  {searching === "destination"
                    ? "Searching..."
                    : "Find destination"}
                </button>
              </div>

              {destinationSuggestions.length > 0 && (
                <ul className="mt-2 divide-y divide-[#eef5f2] overflow-hidden rounded-xl border border-[#D7E3E5] bg-white text-xs">
                  {destinationSuggestions.map((item) => (
                    <li key={item.place_id}>
                      <button
                        type="button"
                        onClick={() => applySearchResult("destination", item)}
                        className="w-full px-3 py-2 text-left hover:bg-[#F1F8F7]"
                      >
                        {item.display_name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {destination && (
                <p className="mt-1.5 break-words text-xs text-[#687A75]">
                  Selected destination:{" "}
                  <span className="font-medium text-[#010202]">
                    {destination.name}
                  </span>
                </p>
              )}
            </div>

            {/* Ride Category Selection */}
            <div className="rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold">2. Choose your ride</h2>
                <span className="text-xs text-[#687A75]">
                  All rides are priced by distance
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {categories.length === 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:col-span-2">
                    <p className="font-semibold">
                      {pricingError ||
                        "Ride pricing is unavailable until valid fare configuration is loaded."}
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadFareConfigs().catch(() => {})}
                      className="mt-2 rounded-lg bg-[#1B554B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#123F37]"
                    >
                      Retry loading fares
                    </button>
                  </div>
                )}
                {categories.map((option) => {
                  const preview = calculateFareBreakdown(option, distanceKm);
                  const isSelected =
                    selectedCategory?.rideCategory === option.rideCategory;
                  const categoryDisabled = false;

                  return (
                    <button
                      key={option.rideCategory}
                      type="button"
                      disabled={categoryDisabled}
                      onClick={() => setSelectedCategoryName(option.rideCategory)}
                      className={`rounded-xl border p-4 text-left transition ${
                        isSelected
                          ? "border-[#74AEED] bg-[#EDF5FE] ring-1 ring-[#74AEED]"
                          : "border-[#E2EAEC] hover:border-[#74AEED] hover:bg-[#F7FAFE]"
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#EAF3FE] text-2xl shadow-inner shadow-white">{option.icon}</span>
                        <span
                          className="rounded-full bg-[#E7F7F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#1B554B]"
                        >
                          {formatCurrencyPkr(option.ratePerKm)} / km
                        </span>
                      </div>

                      <p className="mt-2 font-bold text-[#010202]">
                        {option.rideCategory}
                      </p>

                      <p className="mt-0.5 text-xs text-[#52645F]">
                        {option.description}
                      </p>

                      <p className="mt-2 text-xs font-semibold text-[#52645F]">
                        Base fare: {formatCurrencyPkr(option.baseFare)}
                      </p>
                      <p className="mt-1 text-xs font-semibold text-[#52645F]">
                        Rate: {formatCurrencyPkr(option.ratePerKm)} per km
                      </p>
                      <p className="mt-2 text-sm font-extrabold text-[#1B554B]">
                        Estimated total:{" "}
                        {distanceKm === null
                          ? "Select a destination"
                          : formatCurrencyPkr(preview.finalFare)}
                      </p>
                      <p className="mt-1 text-xs text-[#687A75]">
                        Estimated distance:{" "}
                        {distanceKm === null ? "—" : `${distanceKm} km`}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Passenger Gender & Driver Gender Preference */}
              <div id="passenger-profile" className="mt-4 scroll-mt-6 space-y-3 rounded-xl border border-[#E2EAEC] bg-[#F7FAF9] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#1B554B]">
                      Your gender
                    </p>
                    <p className="text-[11px] text-[#52645F]">
                      Used to enforce gender-aware driver matching.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {(["female", "male"] as const).map((option) => (
                      <button
                        key={option}
                        type="button"
                        disabled={savingGender}
                        onClick={() => void handleSavePassengerGender(option)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize transition ${
                          passengerGender === option
                            ? "border-[#1B554B] bg-[#1B554B] text-white"
                            : "border-[#D7E3E5] bg-white text-[#1B554B] hover:border-[#1B554B]"
                        } disabled:opacity-50`}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#1B554B]">
                    Driver gender preference
                  </p>
                  {passengerGender === "female" ? (
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          ["either", "Either driver"],
                          ["female", "Female driver"],
                          ["male", "Male driver"],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setDriverGenderPreference(value)}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                            driverGenderPreference === value
                              ? "border-[#1B554B] bg-[#E7F7F2] text-[#1B554B]"
                              : "border-[#E2EAEC] bg-white text-[#52645F] hover:border-[#1B554B]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  ) : !passengerGender ? (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                      Select Female or Male above to save your profile and enable Female / Either driver preferences.
                    </p>
                  ) : (
                    <p className="text-xs font-medium text-[#52645F]">
                      Male driver (or female drivers who opted in to accept male passengers).
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Fare Breakdown & Booking Confirmation */}
            <div className="rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
              <h2 className="mb-4 text-lg font-bold">
                3. Fare breakdown & payment
              </h2>

              {routing ? (
                <div className="rounded-xl bg-[#F7FAF9] p-4 text-sm text-[#52645F]">
                  Calculating road distance and travel duration...
                </div>
              ) : !fareBreakdown ? (
                <div className="rounded-xl bg-[#F7FAF9] p-4 text-sm text-[#52645F]">
                  Ride pricing is unavailable until valid fare configuration is loaded.
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-[#F7FAF9] p-3.5">
                      <p className="text-xs text-[#687A75]">Distance</p>
                      <p className="mt-1 text-lg font-extrabold">
                        {distanceKm === null ? "—" : `${distanceKm} km`}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F7FAF9] p-3.5">
                      <p className="text-xs text-[#687A75]">Est. duration</p>
                      <p className="mt-1 text-lg font-extrabold">
                        {journeyMinutes === null
                          ? "—"
                          : `${journeyMinutes} min`}
                      </p>
                    </div>
                  </div>

                  {/* Explicit Fare Breakdown */}
                  <div className="space-y-2 rounded-xl border border-[#E2EAEC] bg-[#fbfdfc] p-4 text-sm">
                    <div className="flex justify-between">
                      <span className="text-[#52645F]">Selected category</span>
                      <span className="font-semibold">
                        {fareBreakdown.rideCategory} (Distance-based)
                      </span>
                    </div>

                    <div className="flex justify-between">
                      <span className="text-[#52645F]">Base fare</span>
                      <span className="font-semibold">
                        {formatCurrencyPkr(fareBreakdown.baseFare)}
                      </span>
                    </div>

                    <div className="flex justify-between">
                      <span className="text-[#52645F]">
                        {`Distance fare (${fareBreakdown.distanceKm} km × PKR ${fareBreakdown.ratePerKm}/km)`}
                      </span>
                      <span className="font-semibold">
                        {formatCurrencyPkr(fareBreakdown.additionalFare)}
                      </span>
                    </div>

                    <div className="border-t border-[#E2EAEC] pt-2 flex items-center justify-between">
                      <span className="font-bold text-[#010202]">
                        Suggested Fare
                      </span>
                      <span className="text-xl font-extrabold text-[#1B554B]">
                        {distanceKm === null
                          ? "Select a destination"
                          : formatCurrencyPkr(fareBreakdown.finalFare)}
                      </span>
                    </div>

                    <div className="border-t border-[#E2EAEC] pt-2.5">
                      <label
                        htmlFor="custom-proposed-fare"
                        className="block text-xs font-semibold text-[#1B554B]"
                      >
                        Propose custom fare (optional, PKR)
                      </label>
                      <input
                        id="custom-proposed-fare"
                        type="number"
                        min="1"
                        step="1"
                        value={customProposedFare}
                        onChange={(e) => setCustomProposedFare(e.target.value)}
                        placeholder={
                          distanceKm !== null
                            ? `Suggested: ${fareBreakdown.finalFare}`
                            : "Enter your offer in PKR"
                        }
                        className="mt-1.5 w-full rounded-xl border border-[#D7E3E5] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B554B]"
                      />
                    </div>
                  </div>

                  {/* Payment Method */}
                  <div>
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#1B554B]">
                      Payment method
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {(["cash", "card", "wallet"] as const).map((method) => (
                        <button
                          key={method}
                          type="button"
                          onClick={() => setPaymentMethod(method)}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                            paymentMethod === method
                              ? "border-[#1B554B] bg-[#E7F7F2] text-[#1B554B]"
                              : "border-[#E2EAEC] text-[#52645F] hover:border-[#1B554B]"
                          }`}
                        >
                          {PAYMENT_METHOD_LABELS[method]}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                      This records your preferred payment method with the ride. TrustGO does not currently process card or wallet payments, and selecting either does not charge you.
                    </p>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleBooking}
                disabled={
                  booking ||
                  routing ||
                  !pricingConfigReady ||
                  !selectedCategory ||
                  !userId ||
                  !destination ||
                  distanceKm === null
                }
                className="mt-5 w-full rounded-xl bg-[#1B554B] px-5 py-3.5 font-bold text-white shadow-md shadow-[#1B554B]/20 transition hover:bg-[#123F37] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {booking
                  ? "Confirming booking in Supabase..."
                  : "Book Ride →"}
              </button>
            </div>
          </section>

          {/* Right column: Interactive Map + Nearby Drivers + Booking History */}
          <section className="order-1 space-y-5 xl:order-2">
            {/* Map Card */}
            <div className="overflow-hidden rounded-[1.6rem] border border-[#D9E6EC] bg-white p-4 shadow-[0_18px_50px_rgba(1,2,2,0.09)] sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">
                    Live Lahore map & ride tracking
                  </h2>
                  <p className="text-xs text-[#52645F]">
                    {activeRide?.driver_id && assignedDriverLocation
                      ? `Assigned driver location updated ${formatRelativeTime(assignedDriverLocation.updated_at)}`
                      : activeRide?.driver_id
                        ? "No fresh driver GPS is available. Waiting for another update..."
                        : driversLoading
                          ? "Refreshing live driver locations..."
                          : `${nearbyDrivers.length} online available driver${
                              nearbyDrivers.length === 1 ? "" : "s"
                            } within ${searchRadiusKm} km`}
                  </p>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <label
                    htmlFor="radius-select"
                    className="font-semibold text-[#52645F]"
                  >
                    Radius:
                  </label>
                  <select
                    id="radius-select"
                    value={searchRadiusKm}
                    onChange={(event) =>
                      setSearchRadiusKm(Number(event.target.value))
                    }
                    className="rounded-lg border border-[#D7E3E5] bg-white px-2.5 py-1.5 font-semibold text-[#010202] outline-none focus:border-[#1B554B]"
                  >
                    {RADIUS_OPTIONS_KM.map((km) => (
                      <option key={km} value={km}>
                        {km} km
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Map Legend */}
              <div className="mb-3 flex flex-wrap gap-3 text-[11px] font-medium text-[#52645F]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-blue-600" />
                  Your GPS
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#1B554B]" />
                  Pickup
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-600" />
                  Destination
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span>🚘 / 👩</span>
                  Nearby Drivers (click marker for info)
                </span>
              </div>

              <div className="tg-map-frame h-[min(72vh,700px)] min-h-[460px]">
                <PassengerMap
                  currentLocation={currentLocation}
                  pickup={mapPickup}
                  destination={mapDestination}
                  routeCoordinates={mapRouteCoordinates}
                  nearbyDrivers={nearbyDrivers}
                  assignedDriverLocation={
                    activeRide?.driver_id ? assignedDriverLocation : null
                  }
                  driverSearchCenter={driverSearchCenter}
                  searchRadiusKm={searchRadiusKm}
                  mapSelectionMode={mapSelectionMode}
                  onMapSelect={handleMapSelect}
                />
              </div>

              {driversError && (
                <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {driversError}
                </p>
              )}

              {/* Nearby Drivers Summary / Empty State */}
              <div className="mt-4">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#010202]">
                    Nearby available drivers
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      selectedCategory &&
                      void loadNearbyDrivers(
                        driverSearchCenter,
                        searchRadiusKm,
                        selectedCategory.rideCategory,
                        effectiveDriverGenderPreference
                      )
                    }
                    disabled={driversLoading || !selectedCategory}
                    className="text-xs font-semibold text-[#1B554B] hover:underline disabled:opacity-50"
                  >
                    Refresh drivers
                  </button>
                </div>

                {driversLoading && nearbyDrivers.length === 0 ? (
                  <p className="rounded-xl bg-[#F7FAF9] p-3 text-xs text-[#52645F]">
                    Searching Supabase for online drivers near you...
                  </p>
                ) : nearbyDrivers.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#CDEFE5] bg-[#F7FAF9] p-4 text-xs leading-5 text-[#52645F]">
                    {effectiveDriverGenderPreference === "female"
                      ? "No verified female drivers with a recent GPS update are available within "
                      : "No online drivers with a recent GPS update were found within "}
                    <span className="font-semibold">{searchRadiusKm} km</span>.
                    You can increase the search radius or submit a ride request;
                    matching follows your selected vehicle category and driver gender preference.
                  </div>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {nearbyDrivers.slice(0, 4).map((driver) => (
                      <div
                        key={driver.driver_id}
                        className="rounded-xl border border-[#E2EAEC] bg-[#fbfdfc] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#010202]">
                            {driver.driver_name}
                          </span>
                          <span className="rounded-full bg-[#E7F7F2] px-2 py-0.5 font-semibold text-[#1B554B]">
                            {driver.distance_km.toFixed(2)} km
                          </span>
                        </div>
                        <p className="mt-1 text-[#52645F]">
                          {driver.vehicle_type}
                          {driver.vehicle_make || driver.vehicle_model
                            ? ` • ${[
                                driver.vehicle_color,
                                driver.vehicle_make,
                                driver.vehicle_model,
                              ]
                                .filter(Boolean)
                                .join(" ")}`
                            : ""}
                        </p>
                        <p className="mt-1 text-[11px] text-[#7B8C88]">
                          Updated {formatRelativeTime(driver.updated_at)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Trusted Emergency Contacts & Notifications */}
            <div id="trusted-contacts" className="scroll-mt-6 rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold">Trusted Contacts</h2>
                  <p className="text-xs text-[#687A75]">
                    People you can share your live journey link with.
                  </p>
                </div>
                <span className="rounded-full bg-[#E7F7F2] px-2.5 py-0.5 text-xs font-semibold text-[#1B554B]">
                  {trustedContacts.length} saved
                </span>
              </div>

              <form onSubmit={handleAddTrustedContact} className="grid min-w-0 gap-2 sm:grid-cols-2 2xl:grid-cols-4">
                <input
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  required
                  maxLength={120}
                  placeholder="Name"
                  className="min-w-0 w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-xs outline-none focus:border-[#1B554B]"
                />
                <input
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  required
                  maxLength={30}
                  placeholder="Phone (+92...)"
                  className="min-w-0 w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-xs outline-none focus:border-[#1B554B]"
                />
                <input
                  value={contactRelation}
                  onChange={(e) => setContactRelation(e.target.value)}
                  maxLength={60}
                  placeholder="Relation (e.g. Sister)"
                  className="min-w-0 w-full rounded-xl border border-[#D7E3E5] px-3 py-2 text-xs outline-none focus:border-[#1B554B]"
                />
                <button
                  type="submit"
                  disabled={savingContact}
                  className="min-w-0 w-full rounded-xl bg-[#1B554B] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#123F37] disabled:opacity-50"
                >
                  {savingContact ? "Saving..." : "+ Add Contact"}
                </button>
              </form>

              {trustedContacts.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {trustedContacts.map((contact) => (
                    <li
                      key={contact.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-[#F7FAF9] px-3 py-2 text-xs"
                    >
                      <span>
                        <span className="font-bold text-[#010202]">
                          {contact.name}
                        </span>{" "}
                        · {contact.phone}
                        {contact.relationship ? ` (${contact.relationship})` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveTrustedContact(contact.id)}
                        className="font-semibold text-red-600 hover:underline"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {notifications.length > 0 && (
              <div id="notifications" className="scroll-mt-6 rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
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
                      className={`break-words rounded-xl border p-3 text-xs ${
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

            {/* Recent Bookings History Card */}
            <div className="rounded-2xl border border-[#E2EAEC] bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">Your bookings</h2>
                  <p className="text-xs text-[#687A75]">
                    Showing bookings for your authenticated passenger account
                  </p>
                </div>
                <Link
                  href="/passenger/rides"
                  className="text-xs font-semibold text-[#1B554B] hover:underline"
                >
                  View all →
                </Link>
              </div>

              {ridesLoading ? (
                <p className="text-sm text-[#52645F]">
                  Loading your bookings...
                </p>
              ) : recentRides.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CDEFE5] bg-[#F7FAF9] p-4 text-sm text-[#52645F]">
                  No bookings yet. Select a pickup, destination, and ride
                  category to book your first TrustGO ride.
                </div>
              ) : (
                <div className="space-y-3">
                  {recentRides.map((ride) => {
                    const rideDriver = assignedDriversByRide[ride.id];
                    return (
                      <article
                        key={ride.id}
                        className="rounded-xl border border-[#E2EAEC] p-4 transition hover:border-[#B7E9DC]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold">
                              {ride.ride_category || ride.ride_type}
                            </p>
                            <p className="font-mono text-[11px] text-[#7B8C88]">
                              ID: {ride.id}
                            </p>
                          </div>
                          <span
                            className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${getStatusBadgeClasses(
                              ride.status
                            )}`}
                          >
                            {getStatusLabel(ride.status)}
                          </span>
                        </div>

                        <div className="mt-2.5 space-y-1 text-xs text-[#52645F]">
                          <p className="break-words">
                            <span className="font-semibold text-[#010202]">
                              From:
                            </span>{" "}
                            {ride.pickup_address}
                          </p>
                          <p className="break-words">
                            <span className="font-semibold text-[#010202]">
                              To:
                            </span>{" "}
                            {ride.destination_address}
                          </p>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#eef5f2] pt-2.5 text-xs">
                          <div className="flex flex-wrap gap-3 text-[#52645F]">
                            <span>
                              {ride.distance_km != null
                                ? `${ride.distance_km} km`
                                : "—"}
                            </span>
                            <span>
                              {ride.estimated_duration_minutes != null
                                ? `${ride.estimated_duration_minutes} min`
                                : "—"}
                            </span>
                            <span className="uppercase">
                              {ride.payment_method || "cash"} (
                              {ride.payment_status || "pending"})
                            </span>
                            <span>Base {formatCurrencyPkr(ride.base_fare)}</span>
                            <span>
                              Distance fare {formatCurrencyPkr(ride.additional_fare)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#687A75]">
                              {ride.final_fare != null ? "Final fare" : "Estimated fare"}
                            </span>
                            <span className="text-sm font-extrabold text-[#1B554B]">
                              {formatCurrencyPkr(ride.final_fare ?? ride.estimated_fare)}
                            </span>
                          </div>
                        </div>

                        {rideDriver && (
                          <p className="mt-2 rounded-lg bg-[#F1F8F7] px-2.5 py-1.5 text-xs text-[#1B554B]">
                            Driver: <span className="font-semibold">{rideDriver.full_name}</span>
                            {rideDriver.vehicle_type
                              ? ` • ${rideDriver.vehicle_type}`
                              : ""}
                            {rideDriver.registration_number
                              ? ` (${rideDriver.registration_number})`
                              : ""}
                          </p>
                        )}

                        <p className="mt-2 text-[11px] text-[#8aa099]">
                          Booked on{" "}
                          {new Date(
                            ride.requested_at || ride.created_at
                          ).toLocaleString()}
                        </p>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
