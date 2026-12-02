"use client";

import L from "leaflet";
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { useEffect, useMemo } from "react";
import "leaflet/dist/leaflet.css";
import { formatRelativeTime, type GeoPoint } from "@/lib/geo";
import type { MapLocation, NearbyDriver } from "@/lib/rides";

export type { MapLocation };

type MapSelectionMode = "none" | "pickup" | "destination";

type PassengerMapProps = {
  currentLocation: GeoPoint | null;
  pickup: MapLocation;
  destination: MapLocation | null;
  routeCoordinates: [number, number][];
  nearbyDrivers: NearbyDriver[];
  driverSearchCenter: GeoPoint;
  searchRadiusKm: number;
  mapSelectionMode?: MapSelectionMode;
  onMapSelect?: (
    kind: "pickup" | "destination",
    lat: number,
    lng: number
  ) => void;
};

function createPinIcon(
  label: string,
  bgColor: string,
  ringColor: string,
  size = 34
) {
  return L.divIcon({
    className: "trustgo-map-icon",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
    html: `<div style="
      width:${size}px;
      height:${size}px;
      border-radius:9999px;
      background:${bgColor};
      border:3px solid #ffffff;
      box-shadow:0 4px 12px rgba(0,0,0,0.22), 0 0 0 3px ${ringColor};
      color:#ffffff;
      font-weight:700;
      font-size:12px;
      display:flex;
      align-items:center;
      justify-content:center;
      line-height:1;
    ">${label}</div>`,
  });
}

function createDriverIcon(isFemale: boolean) {
  const accent = isFemale ? "#078879" : "#d97706";
  const ring = isFemale ? "rgba(7,136,121,0.25)" : "rgba(217,119,6,0.25)";
  return L.divIcon({
    className: "trustgo-driver-icon",
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -18],
    html: `<div style="
      width:36px;
      height:36px;
      border-radius:9999px;
      background:#ffffff;
      border:3px solid ${accent};
      box-shadow:0 4px 12px rgba(0,0,0,0.2), 0 0 0 3px ${ring};
      display:flex;
      align-items:center;
      justify-content:center;
      font-size:16px;
    ">${isFemale ? "👩" : "🚘"}</div>`,
  });
}

function MapUpdater({
  pickup,
  destination,
  routeCoordinates,
}: {
  pickup: MapLocation;
  destination: MapLocation | null;
  routeCoordinates: [number, number][];
}) {
  const map = useMap();

  useEffect(() => {
    if (routeCoordinates.length > 1) {
      map.fitBounds(routeCoordinates, {
        padding: [42, 42],
        maxZoom: 14,
      });
    } else if (destination) {
      map.fitBounds(
        [
          [pickup.lat, pickup.lng],
          [destination.lat, destination.lng],
        ],
        { padding: [42, 42], maxZoom: 14 }
      );
    } else {
      map.setView([pickup.lat, pickup.lng], 13);
    }
  }, [map, pickup, destination, routeCoordinates]);

  return null;
}

function MapClickHandler({
  mode,
  onMapSelect,
}: {
  mode: MapSelectionMode;
  onMapSelect?: (
    kind: "pickup" | "destination",
    lat: number,
    lng: number
  ) => void;
}) {
  useMapEvents({
    click(event) {
      if (mode === "none" || !onMapSelect) return;
      onMapSelect(mode, event.latlng.lat, event.latlng.lng);
    },
  });

  return null;
}

export default function PassengerMap({
  currentLocation,
  pickup,
  destination,
  routeCoordinates,
  nearbyDrivers,
  driverSearchCenter,
  searchRadiusKm,
  mapSelectionMode = "none",
  onMapSelect,
}: PassengerMapProps) {
  const passengerGpsIcon = useMemo(
    () => createPinIcon("YOU", "#2563eb", "rgba(37,99,235,0.28)", 32),
    []
  );
  const pickupIcon = useMemo(
    () => createPinIcon("P", "#078879", "rgba(7,136,121,0.25)", 34),
    []
  );
  const destinationIcon = useMemo(
    () => createPinIcon("D", "#e11d48", "rgba(225,29,72,0.25)", 34),
    []
  );
  const femaleDriverIcon = useMemo(() => createDriverIcon(true), []);
  const standardDriverIcon = useMemo(() => createDriverIcon(false), []);

  return (
    <MapContainer
      center={[pickup.lat, pickup.lng]}
      zoom={13}
      scrollWheelZoom
      className={`h-full min-h-[380px] w-full ${
        mapSelectionMode !== "none" ? "cursor-crosshair" : ""
      }`}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      <MapUpdater
        pickup={pickup}
        destination={destination}
        routeCoordinates={routeCoordinates}
      />

      <MapClickHandler mode={mapSelectionMode} onMapSelect={onMapSelect} />

      <Circle
        center={[driverSearchCenter.lat, driverSearchCenter.lng]}
        radius={searchRadiusKm * 1000}
        pathOptions={{
          color: "#078879",
          fillColor: "#078879",
          fillOpacity: 0.05,
          weight: 1.5,
          dashArray: "6 6",
        }}
      />

      {currentLocation && (
        <Marker
          position={[currentLocation.lat, currentLocation.lng]}
          icon={passengerGpsIcon}
        >
          <Tooltip direction="top" offset={[0, -14]}>
            Your current GPS location
          </Tooltip>
          <Popup>
            <div className="space-y-1 text-xs">
              <p className="font-bold text-blue-700">Your current location</p>
              <p className="text-gray-600">
                {currentLocation.lat.toFixed(5)}, {currentLocation.lng.toFixed(5)}
              </p>
            </div>
          </Popup>
        </Marker>
      )}

      <Marker position={[pickup.lat, pickup.lng]} icon={pickupIcon}>
        <Tooltip direction="top" offset={[0, -14]}>
          Pickup: {pickup.name}
        </Tooltip>
        <Popup>
          <div className="space-y-1 text-xs">
            <p className="font-bold text-[#078879]">Pickup Location</p>
            <p className="text-gray-700">{pickup.name}</p>
          </div>
        </Popup>
      </Marker>

      {destination && (
        <Marker
          position={[destination.lat, destination.lng]}
          icon={destinationIcon}
        >
          <Tooltip direction="top" offset={[0, -14]}>
            Destination: {destination.name}
          </Tooltip>
          <Popup>
            <div className="space-y-1 text-xs">
              <p className="font-bold text-rose-600">Destination</p>
              <p className="text-gray-700">{destination.name}</p>
            </div>
          </Popup>
        </Marker>
      )}

      {nearbyDrivers.map((driver) => {
        const isFemale = driver.driver_gender?.toLowerCase() === "female";
        const vehicleSummary = [
          driver.vehicle_color,
          driver.vehicle_make,
          driver.vehicle_model,
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <Marker
            key={driver.driver_id}
            position={[driver.latitude, driver.longitude]}
            icon={isFemale ? femaleDriverIcon : standardDriverIcon}
          >
            <Tooltip direction="top" offset={[0, -16]}>
              {driver.driver_name} • {driver.distance_km} km away
            </Tooltip>
            <Popup>
              <div className="min-w-[180px] space-y-1.5 text-xs text-[#183b38]">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold">{driver.driver_name}</p>
                  {isFemale && (
                    <span className="rounded-full bg-[#e0f2eb] px-2 py-0.5 text-[10px] font-semibold text-[#078879]">
                      Female
                    </span>
                  )}
                </div>
                <p className="text-gray-700">
                  <span className="font-semibold">Vehicle type:</span>{" "}
                  {driver.vehicle_type || "Standard"}
                </p>
                {vehicleSummary && (
                  <p className="text-gray-600">{vehicleSummary}</p>
                )}
                <p className="font-semibold text-[#078879]">
                  Estimated distance: {driver.distance_km.toFixed(2)} km away
                </p>
                <p className="text-[11px] text-gray-400">
                  GPS updated {formatRelativeTime(driver.updated_at)}
                </p>
              </div>
            </Popup>
          </Marker>
        );
      })}

      {routeCoordinates.length > 1 && (
        <Polyline
          positions={routeCoordinates}
          pathOptions={{
            color: "#078879",
            weight: 5,
            opacity: 0.9,
          }}
        />
      )}
    </MapContainer>
  );
}
