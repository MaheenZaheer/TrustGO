"use client";

import L from "leaflet";
import { useEffect, useRef } from "react";
import type { GeoPoint } from "@/lib/geo";

type RideMapProps = {
  pickup: GeoPoint & { name: string };
  destination: GeoPoint & { name: string };
  driverLocation: GeoPoint | null;
  routeCoordinates: [number, number][];
};

function pin(label: string, color: string) {
  return L.divIcon({
    className: "trustgo-ride-map-pin",
    html: `<span style="display:grid;place-items:center;width:34px;height:34px;border:3px solid #fff;border-radius:999px;background:${color};box-shadow:0 4px 14px #01020235;color:#fff;font-size:11px;font-weight:800">${label}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

export default function DriverRideMap({
  pickup,
  destination,
  driverLocation,
  routeCoordinates,
}: RideMapProps) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const lastViewKeyRef = useRef("");

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const map = L.map(element, { zoomControl: true, scrollWheelZoom: false });
    map.setView([pickup.lat, pickup.lng], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);
    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);
    lastViewKeyRef.current = "";

    return () => {
      map.stop();
      map.closePopup();
      map.off();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, [pickup.lat, pickup.lng]);

  useEffect(() => {
    const map = mapRef.current;
    const layers = layerRef.current;
    if (!map || !layers || !elementRef.current?.isConnected) return;
    layers.clearLayers();
    const bounds: L.LatLngExpression[] = [
      [pickup.lat, pickup.lng],
      [destination.lat, destination.lng],
    ];

    L.marker([pickup.lat, pickup.lng], { icon: pin("P", "#1B554B") })
      .bindTooltip(`Pickup: ${pickup.name}`, { direction: "top" })
      .addTo(layers);
    L.marker([destination.lat, destination.lng], { icon: pin("D", "#74AEED") })
      .bindTooltip(`Destination: ${destination.name}`, { direction: "top" })
      .addTo(layers);

    if (driverLocation) {
      bounds.push([driverLocation.lat, driverLocation.lng]);
      L.marker([driverLocation.lat, driverLocation.lng], {
        icon: pin("YOU", "#24B491"),
      })
        .bindTooltip("Your latest GPS location", { direction: "top" })
        .addTo(layers);
    }
    const viewKey = JSON.stringify([pickup.lat, pickup.lng, destination.lat, destination.lng, routeCoordinates]);
    if (viewKey !== lastViewKeyRef.current && routeCoordinates.length > 1) {
      L.polyline(routeCoordinates, {
        color: "#1B554B",
        weight: 5,
        opacity: 0.82,
      }).addTo(layers);
      map.fitBounds(routeCoordinates, { padding: [28, 28], maxZoom: 15, animate: false });
      lastViewKeyRef.current = viewKey;
    } else if (viewKey !== lastViewKeyRef.current) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [28, 28], maxZoom: 15, animate: false });
      lastViewKeyRef.current = viewKey;
    } else if (routeCoordinates.length > 1) {
      L.polyline(routeCoordinates, {
        color: "#1B554B",
        weight: 5,
        opacity: 0.82,
      }).addTo(layers);
    }
  }, [pickup, destination, driverLocation, routeCoordinates]);

  return <div ref={elementRef} className="h-full min-h-[250px] w-full" aria-label="Active ride map showing pickup, destination, route, and latest driver GPS" />;
}
