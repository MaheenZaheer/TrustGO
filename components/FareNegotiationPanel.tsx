"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { readApiResponse } from "@/lib/api/client";
import { formatCurrencyPkr, type FareOfferRecord } from "@/lib/rides";

type FareNegotiationPanelProps = {
  rideId: string;
  role: "passenger" | "driver";
  estimatedFare: number | null;
  finalFare: number | null;
  agreedFare?: number | null;
  fareLockedAt?: string | null;
  rideStatus: string;
  onFareUpdated?: () => void;
};

export function FareNegotiationPanel({
  rideId,
  role,
  estimatedFare,
  finalFare,
  agreedFare,
  fareLockedAt,
  rideStatus,
  onFareUpdated,
}: FareNegotiationPanelProps) {
  const [supabase] = useState(() => createClient());
  const [offers, setOffers] = useState<FareOfferRecord[]>([]);
  const [rideFare, setRideFare] = useState<{
    estimated_fare: number | null;
    final_fare: number | null;
    agreed_fare: number | null;
    fare_locked_at: string | null;
  }>({
    estimated_fare: estimatedFare,
    final_fare: finalFare,
    agreed_fare: agreedFare ?? null,
    fare_locked_at: fareLockedAt ?? null,
  });
  const [offerAmount, setOfferAmount] = useState("");
  const [offerNotes, setOfferNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const loadOffers = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/rides/fare-offers?rideId=${encodeURIComponent(rideId)}`,
        { cache: "no-store" }
      );
      const data = await readApiResponse<{
        offers: FareOfferRecord[];
        rideFare: {
          estimated_fare: number | null;
          final_fare: number | null;
          agreed_fare: number | null;
          fare_locked_at: string | null;
        };
      }>(response);
      setOffers(data.offers);
      setRideFare(data.rideFare);
    } catch {
      // Keep existing state if a background refresh fails
    } finally {
      setLoading(false);
    }
  }, [rideId]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) void loadOffers();
    }, 0);

    const channel = supabase
      .channel(`fare-offers-${rideId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ride_fare_offers",
          filter: `ride_id=eq.${rideId}`,
        },
        () => {
          void loadOffers();
          onFareUpdated?.();
        }
      )
      .subscribe();

    return () => {
      active = false;
      window.clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [supabase, rideId, loadOffers, onFareUpdated]);

  const isLocked = Boolean(rideFare.fare_locked_at);
  const canNegotiate =
    !isLocked && (rideStatus === "pending" || rideStatus === "accepted");
  const pendingCounterpartyOffer = offers.find(
    (offer) => offer.status === "pending" && offer.proposer_role !== role
  );

  async function handleProposeOffer() {
    setError("");
    setStatusMessage("");
    const parsed = Number(offerAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Enter a valid fare amount in PKR.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/rides/fare-offers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rideId,
          amount: parsed,
          notes: offerNotes.trim() || undefined,
        }),
      });
      await readApiResponse<{ offer: unknown }>(response);
      setOfferAmount("");
      setOfferNotes("");
      setStatusMessage("Fare offer sent.");
      await loadOffers();
      onFareUpdated?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send fare offer."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRespondOffer(
    offerId: string,
    decision: "accepted" | "rejected"
  ) {
    setError("");
    setStatusMessage("");
    setBusy(true);
    try {
      const response = await fetch("/api/rides/fare-offers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offerId, decision }),
      });
      await readApiResponse<{ result: unknown }>(response);
      setStatusMessage(
        decision === "accepted"
          ? "Fare offer accepted and locked for this ride."
          : "Fare offer rejected."
      );
      await loadOffers();
      onFareUpdated?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not respond to fare offer."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[#D7E3E5] bg-[#F7FAF9] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#1B554B]">
            Two-Way Fare Negotiation
          </p>
          <p className="mt-0.5 text-xs text-[#52645F]">
            Suggested fare: {formatCurrencyPkr(rideFare.estimated_fare)}
            {rideFare.agreed_fare != null
              ? ` • Agreed fare: ${formatCurrencyPkr(rideFare.agreed_fare)}`
              : ` • Current fare: ${formatCurrencyPkr(rideFare.final_fare ?? rideFare.estimated_fare)}`}
          </p>
        </div>
        {isLocked && (
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
            Fare Locked
          </span>
        )}
      </div>

      {pendingCounterpartyOffer && canNegotiate && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-xs font-bold text-amber-900">
            {pendingCounterpartyOffer.proposer_role === "driver"
              ? "Driver counteroffer"
              : "Passenger proposed fare"}
            : {formatCurrencyPkr(pendingCounterpartyOffer.amount)}
          </p>
          {pendingCounterpartyOffer.notes && (
            <p className="mt-0.5 text-xs text-amber-800">
              {pendingCounterpartyOffer.notes}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void handleRespondOffer(pendingCounterpartyOffer.id, "accepted")
              }
              className="rounded-lg bg-[#1B554B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#123F37] disabled:opacity-50"
            >
              Accept {formatCurrencyPkr(pendingCounterpartyOffer.amount)}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void handleRespondOffer(pendingCounterpartyOffer.id, "rejected")
              }
              className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {canNegotiate && (
        <div className="mt-3.5 grid gap-2 sm:grid-cols-[9.5rem_minmax(0,1fr)_auto] sm:items-center">
          <input
            type="number"
            min="1"
            step="1"
            value={offerAmount}
            onChange={(e) => setOfferAmount(e.target.value)}
            placeholder={
              role === "passenger"
                ? "Your offer (PKR)"
                : "Counteroffer (PKR)"
            }
            className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs outline-none focus:border-teal-700"
          />
          <input
            type="text"
            value={offerNotes}
            onChange={(e) => setOfferNotes(e.target.value)}
            placeholder="Optional note"
            className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs outline-none focus:border-teal-700"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleProposeOffer()}
            className="tg-button-primary whitespace-nowrap px-4 py-2 text-xs disabled:opacity-50"
          >
            {busy ? "Sending..." : role === "passenger" ? "Send Offer" : "Propose Fare"}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs font-semibold text-red-700">
          {error}
        </p>
      )}
      {statusMessage && (
        <p role="status" className="mt-2 text-xs font-semibold text-[#1B554B]">
          {statusMessage}
        </p>
      )}

      {!loading && offers.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-[#E2EAEC] pt-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#52645F]">
            Negotiation History
          </p>
          {offers.slice(0, 6).map((offer) => (
            <div
              key={offer.id}
              className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52645F]"
            >
              <span>
                <span className="font-semibold capitalize text-[#010202]">
                  {offer.proposer_role}
                </span>{" "}
                proposed{" "}
                <span className="font-bold text-[#010202]">
                  {formatCurrencyPkr(offer.amount)}
                </span>
                {offer.notes ? ` — ${offer.notes}` : ""}
              </span>
              <span className="rounded-full border border-[#D7E3E5] bg-white px-2 py-0.5 text-[10px] font-semibold uppercase">
                {offer.status}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
