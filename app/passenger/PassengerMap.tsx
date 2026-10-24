
"use client";

import {
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import { useEffect } from "react";
import "leaflet/dist/leaflet.css";

const places = [
  { name: "UET Lahore", position: [31.577, 74.357] as [number, number] },
  { name: "Mall Road", position: [31.566, 74.324] as [number, number] },
  { name: "Packages Mall", position: [31.466, 74.355] as [number, number] },
  { name: "Lahore Airport", position: [31.521, 74.403] as [number, number] },
  { name: "Johar Town", position: [31.469, 74.272] as [number, number] },
];

function MapFocus({ destination }: { destination: string }) {
  const map = useMap();

  useEffect(() => {
    const place = places.find((item) => item.name === destination);
    if (place) {
      map.flyTo(place.position, 13, { duration: 1 });
    }
  }, [destination, map]);

  return null;
}

export default function PassengerMap({
  destination,
}: {
  destination: string;
}) {
  const pickup: [number, number] = [31.577, 74.357];
  const selected = places.find((place) => place.name === destination);
  const route = selected
    ? [pickup, selected.position]
    : [pickup];

  return (
    <MapContainer
      center={pickup}
      zoom={12}
      scrollWheelZoom
      className="h-full min-h-[360px] w-full"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      <MapFocus destination={destination} />

      <CircleMarker
        center={pickup}
        radius={9}
        pathOptions={{ color: "#078879", fillColor: "#078879", fillOpacity: 1 }}
      >
        <Tooltip>Your pickup: UET Lahore</Tooltip>
      </CircleMarker>

      {selected && (
        <>
          <CircleMarker
            center={selected.position}
            radius={9}
            pathOptions={{ color: "#f05b70", fillColor: "#f05b70", fillOpacity: 1 }}
          >
            <Tooltip>{selected.name}</Tooltip>
          </CircleMarker>
          <Polyline
            positions={route}
            pathOptions={{ color: "#078879", weight: 5, dashArray: "8 8" }}
          />
        </>
      )}
    </MapContainer>
  );
}
