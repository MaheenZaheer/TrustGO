"use client";

import L from "leaflet";
import { useEffect, useRef } from "react";
import { formatRelativeTime, type GeoPoint } from "@/lib/geo";
import type {
  AssignedDriverLocation,
  MapLocation,
  NearbyDriver,
} from "@/lib/rides";

export type { MapLocation };

type MapSelectionMode = "none" | "pickup" | "destination";

type PassengerMapProps = {
  currentLocation: GeoPoint | null;
  pickup: MapLocation;
  destination: MapLocation | null;
  routeCoordinates: [number, number][];
  nearbyDrivers: NearbyDriver[];
  assignedDriverLocation: AssignedDriverLocation | null;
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
  const accent = isFemale ? "#1B554B" : "#d97706";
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

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildGpsPopup(currentLocation: GeoPoint) {
  const wrap = makeEl("div", "space-y-1 text-xs");
  wrap.append(
    makeEl("p", "font-bold text-blue-700", "Your current location"),
    makeEl(
      "p",
      "text-gray-600",
      `${currentLocation.lat.toFixed(5)}, ${currentLocation.lng.toFixed(5)}`
    )
  );
  return wrap;
}

function buildPlacePopup(
  title: string,
  titleClass: string,
  name: string
) {
  const wrap = makeEl("div", "space-y-1 text-xs");
  wrap.append(
    makeEl("p", titleClass, title),
    makeEl("p", "text-gray-700", name)
  );
  return wrap;
}

function buildDriverPopup(driver: NearbyDriver, isFemale: boolean) {
  const wrap = makeEl(
    "div",
    "min-w-[180px] space-y-1.5 text-xs text-[#010202]"
  );

  const header = makeEl("div", "flex items-center justify-between gap-2");
  header.append(makeEl("p", "text-sm font-bold", driver.driver_name));
  if (isFemale) {
    header.append(
      makeEl(
        "span",
        "rounded-full bg-[#E7F7F2] px-2 py-0.5 text-[10px] font-semibold text-[#1B554B]",
        "Female"
      )
    );
  }
  wrap.append(header);

  const vehicleType = makeEl("p", "text-gray-700");
  vehicleType.append(
    makeEl("span", "font-semibold", "Vehicle type:"),
    document.createTextNode(` ${driver.vehicle_type || "Standard"}`)
  );
  wrap.append(vehicleType);

  const vehicleSummary = [
    driver.vehicle_color,
    driver.vehicle_make,
    driver.vehicle_model,
  ]
    .filter(Boolean)
    .join(" ");
  if (vehicleSummary) {
    wrap.append(makeEl("p", "text-gray-600", vehicleSummary));
  }

  wrap.append(
    makeEl(
      "p",
      "font-semibold text-[#1B554B]",
      `Estimated distance: ${driver.distance_km.toFixed(2)} km away`
    ),
    makeEl(
      "p",
      "text-[11px] text-gray-400",
      `GPS updated ${formatRelativeTime(driver.updated_at)}`
    )
  );

  return wrap;
}

export default function PassengerMap({
  currentLocation,
  pickup,
  destination,
  routeCoordinates,
  nearbyDrivers,
  assignedDriverLocation,
  driverSearchCenter,
  searchRadiusKm,
  mapSelectionMode = "none",
  onMapSelect,
}: PassengerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const viewTimerRef = useRef<number | null>(null);
  const assignedDriverMarkerRef = useRef<L.Marker | null>(null);

  // Rebuild the map when the pickup or destination coordinates change.
  const mapKey = `${pickup.lat},${pickup.lng}|${
    destination ? `${destination.lat},${destination.lng}` : "none"
  }`;
  const initialCenterRef = useRef<[number, number]>([pickup.lat, pickup.lng]);
  const clickStateRef = useRef<{
    mode: MapSelectionMode;
    onMapSelect?: PassengerMapProps["onMapSelect"];
  }>({ mode: mapSelectionMode, onMapSelect });

  useEffect(() => {
    clickStateRef.current = { mode: mapSelectionMode, onMapSelect };
  }, [mapSelectionMode, onMapSelect]);

  // Create the Leaflet map only in the browser, after the container div exists.
  // The cleanup removes the map, so a React Strict Mode or HMR remount starts clean.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = L.map(container, {
      center: initialCenterRef.current,
      zoom: 13,
      scrollWheelZoom: true,
      zoomAnimation: false,
      fadeAnimation: false,
    });

    const tileLayer = L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        subdomains: "abc",
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }
    ).addTo(map);

    const layers = L.layerGroup().addTo(map);

    map.on("click", (event: L.LeafletMouseEvent) => {
      const { mode, onMapSelect: select } = clickStateRef.current;
      if (mode === "none" || !select) return;
      select(mode, event.latlng.lat, event.latlng.lng);
    });

    mapRef.current = map;
    layersRef.current = layers;
    tileLayerRef.current = tileLayer;

    // The container can start hidden or change size after mount. Recalculate the
    // map size so Leaflet requests tiles for the real visible area.
    map.invalidateSize();
    const sizeTimer = window.setTimeout(() => map.invalidateSize(), 300);
    const sizeObserver = new ResizeObserver(() => map.invalidateSize());
    sizeObserver.observe(container);

    map.on("zoomend", () => map.invalidateSize());
    map.on("moveend", () => map.invalidateSize());

    const handleWindowLoad = () => map.invalidateSize();
    if (document.readyState === "complete") {
      handleWindowLoad();
    } else {
      window.addEventListener("load", handleWindowLoad);
    }

    return () => {
      window.clearTimeout(sizeTimer);
      if (viewTimerRef.current !== null) {
        window.clearTimeout(viewTimerRef.current);
        viewTimerRef.current = null;
      }
      window.removeEventListener("load", handleWindowLoad);
      sizeObserver.disconnect();
      map.stop();
      map.closePopup();
      layers.clearLayers();
      map.off();
      map.remove();
      assignedDriverMarkerRef.current = null;
      mapRef.current = null;
      layersRef.current = null;
      tileLayerRef.current = null;
    };
  }, [mapKey]);

  // Draw the GPS point, pickup, destination, drivers, search radius, and route.
  useEffect(() => {
    const map = mapRef.current;
    const layers = layersRef.current;
    if (!map || !layers || !containerRef.current?.isConnected) return;
    map.closePopup();
    layers.clearLayers();

    L.circle([driverSearchCenter.lat, driverSearchCenter.lng], {
      radius: searchRadiusKm * 1000,
      color: "#1B554B",
      fillColor: "#1B554B",
      fillOpacity: 0.05,
      weight: 1.5,
      dashArray: "6 6",
    }).addTo(layers);

    if (currentLocation) {
      L.marker([currentLocation.lat, currentLocation.lng], {
        icon: createPinIcon("YOU", "#2563eb", "rgba(37,99,235,0.28)", 32),
      })
        .bindTooltip("Your current GPS location", {
          direction: "top",
          offset: [0, -14],
        })
        .bindPopup(buildGpsPopup(currentLocation))
        .addTo(layers);
    }

    L.marker([pickup.lat, pickup.lng], {
      icon: createPinIcon("P", "#1B554B", "rgba(7,136,121,0.25)", 34),
    })
      .bindTooltip(`Pickup: ${pickup.name}`, {
        direction: "top",
        offset: [0, -14],
      })
      .bindPopup(buildPlacePopup("Pickup Location", "font-bold text-[#1B554B]", pickup.name))
      .addTo(layers);

    if (destination) {
      L.marker([destination.lat, destination.lng], {
        icon: createPinIcon("D", "#e11d48", "rgba(225,29,72,0.25)", 34),
      })
        .bindTooltip(`Destination: ${destination.name}`, {
          direction: "top",
          offset: [0, -14],
        })
        .bindPopup(
          buildPlacePopup("Destination", "font-bold text-rose-600", destination.name)
        )
        .addTo(layers);
    }

    const femaleDriverIcon = createDriverIcon(true);
    const standardDriverIcon = createDriverIcon(false);

    for (const driver of nearbyDrivers) {
      const isFemale = driver.driver_gender?.toLowerCase() === "female";
      L.marker([driver.latitude, driver.longitude], {
        icon: isFemale ? femaleDriverIcon : standardDriverIcon,
      })
        .bindTooltip(`${driver.driver_name} • ${driver.distance_km} km away`, {
          direction: "top",
          offset: [0, -16],
        })
        .bindPopup(buildDriverPopup(driver, isFemale))
        .addTo(layers);
    }

    if (routeCoordinates.length > 1) {
      L.polyline(routeCoordinates, {
        color: "#1B554B",
        weight: 5,
        opacity: 0.9,
      }).addTo(layers);
    }
  }, [
    currentLocation,
    pickup,
    destination,
    routeCoordinates,
    nearbyDrivers,
    driverSearchCenter,
    searchRadiusKm,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !containerRef.current?.isConnected) return;
    if (!assignedDriverLocation) {
      assignedDriverMarkerRef.current?.remove();
      assignedDriverMarkerRef.current = null;
      return;
    }

    const position: L.LatLngExpression = [
      assignedDriverLocation.latitude,
      assignedDriverLocation.longitude,
    ];
    let marker = assignedDriverMarkerRef.current;
    if (!marker) {
      marker = L.marker(position, {
        icon: createPinIcon("DRIVER", "#7c3aed", "rgba(124,58,237,0.25)", 40),
      })
        .bindTooltip("Your assigned driver", {
          direction: "top",
          offset: [0, -16],
        })
        .bindPopup(
          buildPlacePopup(
            "Your assigned driver",
            "font-bold text-violet-700",
            `Location updated ${formatRelativeTime(assignedDriverLocation.updated_at)}`
          )
        )
        .addTo(map);
      assignedDriverMarkerRef.current = marker;
      const markerElement = marker.getElement();
      if (markerElement) markerElement.style.transition = "transform 700ms linear";
    } else {
      marker.setLatLng(position);
    }
    marker.setPopupContent(
      buildPlacePopup(
        "Your assigned driver",
        "font-bold text-violet-700",
        `Location updated ${formatRelativeTime(assignedDriverLocation.updated_at)}`
      )
    );
  }, [assignedDriverLocation, mapKey]);

  // Keep the view fitted to the route or pickup/destination.
  // Animate is false: Leaflet's animated view change schedules a frame that
  // map.remove() cannot cancel, and that frame reads a removed map pane.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !containerRef.current?.isConnected) return;

    if (routeCoordinates.length > 1) {
      map.fitBounds(routeCoordinates, {
        padding: [42, 42],
        maxZoom: 14,
        animate: false,
      });
    } else if (destination) {
      map.fitBounds(
        [
          [pickup.lat, pickup.lng],
          [destination.lat, destination.lng],
        ],
        { padding: [42, 42], maxZoom: 14, animate: false }
      );
    } else {
      map.setView([pickup.lat, pickup.lng], 13, { animate: false });
    }

    // Recalculate the map size and reload tiles after the view changes.
    if (viewTimerRef.current !== null) {
      window.clearTimeout(viewTimerRef.current);
    }
    viewTimerRef.current = window.setTimeout(() => {
      viewTimerRef.current = null;
      map.invalidateSize();
      tileLayerRef.current?.redraw();
    }, 0);
  }, [pickup, destination, routeCoordinates, mapKey]);

  return (
    <div
      key={mapKey}
      ref={containerRef}
      className={`h-full min-h-[380px] w-full ${
        mapSelectionMode !== "none" ? "cursor-crosshair" : ""
      }`}
    />
  );
}
