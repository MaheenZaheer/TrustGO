"use client";

import { useEffect, useState } from "react";
import { PageHeading } from "@/components/portal-ui";

type FareConfiguration = {
  ride_category: string;
  base_fare: number | string;
  rate_per_km: number | string;
  updated_at: string;
};

export default function FareConfigurationPage() {
  const [configurations, setConfigurations] = useState<FareConfiguration[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingCategory, setSavingCategory] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadConfigurations() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/admin/fare-config", {
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(
            result.error?.message ?? "Fare configuration could not be loaded."
          );
        }
        if (!cancelled) {
          setConfigurations(result.data.configurations as FareConfiguration[]);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Fare configuration could not be loaded."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadConfigurations();
    return () => {
      cancelled = true;
    };
  }, []);

  function updateConfiguration(
    rideCategory: string,
    field: "base_fare" | "rate_per_km",
    value: string
  ) {
    setConfigurations((current) =>
      current.map((configuration) =>
        configuration.ride_category === rideCategory
          ? { ...configuration, [field]: value }
          : configuration
      )
    );
  }

  async function saveConfiguration(configuration: FareConfiguration) {
    setSavingCategory(configuration.ride_category);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/fare-config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rideCategory: configuration.ride_category,
          baseFare: Number(configuration.base_fare),
          ratePerKm: Number(configuration.rate_per_km),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(
          result.error?.message ?? "Fare configuration could not be saved."
        );
      }

      const saved = result.data.configuration as FareConfiguration;
      setConfigurations((current) =>
        current.map((item) =>
          item.ride_category === saved.ride_category ? saved : item
        )
      );
      setMessage(`${saved.ride_category} fare configuration saved.`);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Fare configuration could not be saved."
      );
    } finally {
      setSavingCategory("");
    }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeading
        eyebrow="Pricing controls"
        title="Fare configuration"
        description="Update active base fares and per-kilometre rates. Each saved change is recorded in the admin audit log."
      />

      {error && (
        <p role="alert" className="mb-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-5 rounded-xl bg-[#f0faf5] p-4 text-sm text-[#176b5e]">
          {message}
        </p>
      )}

      {loading ? (
        <p className="rounded-2xl border border-[#E2EAEC] bg-white p-6 text-sm text-[#52645F]">
          Loading fare configuration...
        </p>
      ) : (
        <section aria-label="Ride category fare settings" className="grid gap-4 md:grid-cols-2">
          {configurations.map((configuration) => (
            <form
              key={configuration.ride_category}
              onSubmit={(event) => {
                event.preventDefault();
                void saveConfiguration(configuration);
              }}
              className="tg-card p-5"
            >
              <h2 className="text-lg font-bold text-[#010202]">
                {configuration.ride_category}
              </h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-semibold text-[#1B554B]">
                  Base fare (PKR)
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    step="0.01"
                    required
                    value={configuration.base_fare}
                    onChange={(event) =>
                      updateConfiguration(
                        configuration.ride_category,
                        "base_fare",
                        event.target.value
                      )
                    }
                    className="mt-1 block w-full rounded-xl border border-[#D7E3E5] px-3 py-2 font-normal"
                  />
                </label>
                <label className="text-sm font-semibold text-[#1B554B]">
                  Per kilometre (PKR)
                  <input
                    type="number"
                    min="0"
                    max="10000"
                    step="0.01"
                    required
                    value={configuration.rate_per_km}
                    onChange={(event) =>
                      updateConfiguration(
                        configuration.ride_category,
                        "rate_per_km",
                        event.target.value
                      )
                    }
                    className="mt-1 block w-full rounded-xl border border-[#D7E3E5] px-3 py-2 font-normal"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={savingCategory !== ""}
                className="mt-4 rounded-xl bg-[#1B554B] px-4 py-2 text-sm font-bold text-white hover:bg-[#123F37] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {savingCategory === configuration.ride_category
                  ? "Saving..."
                  : "Save fare"}
              </button>
            </form>
          ))}
          {!configurations.length && (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
              No supported active fare configurations are available.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
