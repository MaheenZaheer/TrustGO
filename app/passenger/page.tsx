
"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import Link from "next/link";

const PassengerMap = dynamic(() => import("./PassengerMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[360px] items-center justify-center bg-[#e0f2eb] text-[#52716c]">
      Loading Lahore map...
    </div>
  ),
});

const destinations = [
  "UET Lahore",
  "Mall Road",
  "Packages Mall",
  "Lahore Airport",
  "Johar Town",
];

const rides = [
  { name: "Standard", time: "4 min", fare: 300, icon: "🚘" },
  { name: "Women Driver", time: "6 min", fare: 380, icon: "👩" },
  { name: "Comfort", time: "7 min", fare: 450, icon: "🚙" },
  { name: "SUV", time: "10 min", fare: 650, icon: "🚗" },
];

export default function PassengerPage() {
  const [destination, setDestination] = useState("");
  const [rideType, setRideType] = useState("Standard");
  const [message, setMessage] = useState("");

  const selectedRide = rides.find((ride) => ride.name === rideType)!;

  function handleBooking() {
    if (!destination) {
      setMessage("Please select your destination first.");
      return;
    }

    setMessage(
      `Your ${rideType} ride to ${destination} is ready for the next booking step.`
    );
  }

  return (
    <main className="min-h-screen bg-[#f7fbf9] text-[#183b38]">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 border-r border-[#dcece5] bg-white p-6 md:flex md:flex-col">
          <Link href="/" className="text-2xl font-extrabold">
            Trust<span className="text-[#078879]">GO</span>
          </Link>
          <p className="mt-1 text-xs text-[#718c85]">Safer Rides. Brighter Journeys.</p>

          <nav className="mt-10 space-y-2">
            {[
              ["⌂", "Home", "/passenger"],
              ["↗", "Book a Ride", "/passenger"],
              ["◷", "My Rides", "/passenger/rides"],
              ["♡", "Emergency", "/passenger/emergency"],
              ["♙", "Profile", "/passenger/profile"],
              ["⚙", "Settings", "/passenger/settings"],
            ].map(([icon, label, href]) => (
              <Link
                key={label}
                href={href}
                className={`flex items-center gap-3 rounded-xl px-4 py-3 font-medium transition hover:bg-[#e0f2eb] ${
                  label === "Home" ? "bg-[#d9f0e9] text-[#078879]" : ""
                }`}
              >
                <span>{icon}</span>
                {label}
              </Link>
            ))}
          </nav>

          <div className="mt-auto rounded-2xl bg-[#e0f2eb] p-4">
            <p className="font-bold">Your safety matters</p>
            <p className="mt-2 text-sm leading-6 text-[#52716c]">
              Verified drivers and thoughtful ride features.
            </p>
          </div>
        </aside>

        <section className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold sm:text-3xl">
                Welcome to TrustGO
              </h1>
              <p className="mt-2 text-[#607a75]">
                Where would you like to go today?
              </p>
            </div>
            <Link
              href="/login"
              className="rounded-xl border border-[#d7e6df] bg-white px-4 py-2 text-sm font-semibold hover:border-[#078879]"
            >
              Log out
            </Link>
          </header>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0 space-y-5">
              <div className="grid gap-5 rounded-3xl border border-[#dcece5] bg-white p-5 shadow-sm lg:grid-cols-[minmax(270px,0.8fr)_1.2fr]">
                <div className="space-y-5">
                  <div>
                    <p className="text-sm font-semibold text-[#078879]">PICKUP LOCATION</p>
                    <div className="mt-2 rounded-xl border border-[#d7e6df] bg-[#f7fbf9] p-3">
                      Your pickup: UET Lahore
                    </div>
                  </div>

                  <div>
                    <label htmlFor="destination" className="text-sm font-semibold text-[#078879]">
                      DROP-OFF LOCATION
                    </label>
                    <select
                      id="destination"
                      value={destination}
                      onChange={(event) => {
                        setDestination(event.target.value);
                        setMessage("");
                      }}
                      className="mt-2 w-full rounded-xl border border-[#d7e6df] bg-white p-3 outline-none focus:border-[#078879]"
                    >
                      <option value="">Where would you like to go?</option>
                      {destinations.map((place) => (
                        <option key={place} value={place}>{place}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <p className="mb-3 text-sm font-semibold">Choose your ride</p>
                    <div className="grid grid-cols-2 gap-2">
                      {rides.map((ride) => (
                        <button
                          key={ride.name}
                          type="button"
                          onClick={() => {
                            setRideType(ride.name);
                            setMessage("");
                          }}
                          className={`rounded-xl border p-3 text-left transition ${
                            rideType === ride.name
                              ? "border-[#078879] bg-[#e0f2eb]"
                              : "border-[#e0eae5] hover:border-[#078879]"
                          }`}
                        >
                          <span className="text-xl">{ride.icon}</span>
                          <span className="mt-2 block text-sm font-bold">{ride.name}</span>
                          <span className="mt-1 block text-xs text-[#718c85]">{ride.time}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#f7fbf9] p-3">
                    <p className="text-sm text-[#607a75]">Estimated fare</p>
                    <p className="mt-1 text-2xl font-extrabold">
                      Rs. {selectedRide.fare}
                    </p>
                    <p className="mt-1 text-xs text-[#829892]">
                      Sample fare only; actual fares will be calculated later.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleBooking}
                    className="w-full rounded-xl bg-[#078879] px-5 py-4 font-bold text-white transition hover:bg-[#066e62]"
                  >
                    Book Ride →
                  </button>

                  {message && (
                    <p role="status" className="rounded-xl bg-[#e0f2eb] p-3 text-sm leading-6 text-[#176b5e]">
                      {message}
                    </p>
                  )}
                </div>

                <div className="min-h-[360px] overflow-hidden rounded-2xl">
                  <PassengerMap destination={destination} />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                {[
                  ["✓", "Verified Drivers", "Driver verification supports safer journeys."],
                  ["♡", "Your Preferences", "Choose ride options that suit you."],
                  ["⌖", "Ride Updates", "Follow your ride status as it changes."],
                ].map(([icon, title, description]) => (
                  <div key={title} className="rounded-2xl border border-[#e0eee8] bg-white p-5">
                    <span className="text-2xl text-[#078879]">{icon}</span>
                    <h2 className="mt-3 font-bold">{title}</h2>
                    <p className="mt-2 text-sm leading-6 text-[#607a75]">{description}</p>
                  </div>
                ))}
              </div>
            </div>

            <aside className="space-y-5">
              <div className="rounded-2xl bg-[#086f66] p-6 text-white">
                <h2 className="text-xl font-extrabold">Move safely with TrustGO</h2>
                <p className="mt-2 text-sm leading-6 text-white/80">
                  Because every journey matters.
                </p>
              </div>

              <div className="rounded-2xl border border-[#dcece5] bg-white p-5">
                <h2 className="font-bold">Quick Actions</h2>
                <Link href="/passenger" className="mt-4 block rounded-xl bg-[#f7fbf9] p-3 text-sm hover:bg-[#e0f2eb]">
                  ↗ Book a Ride
                </Link>
                <Link href="/passenger/emergency" className="mt-2 block rounded-xl bg-[#f7fbf9] p-3 text-sm hover:bg-[#e0f2eb]">
                  ☎ Emergency Contact
                </Link>
                <p className="mt-3 text-xs leading-5 text-[#718c85]">
                  Emergency contact setup will be connected in a later step.
                </p>
              </div>

              <div className="rounded-2xl border border-[#dcece5] bg-white p-5">
                <h2 className="font-bold">Recent Rides</h2>
                <p className="mt-3 text-sm leading-6 text-[#718c85]">
                  Your completed and active rides will appear here once ride history is connected to Supabase.
                </p>
              </div>
            </aside>
          </div>
        </section>
      </div>
    </main>
  );
}
