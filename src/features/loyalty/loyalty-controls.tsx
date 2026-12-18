"use client";

import { useEffect, useState } from "react";

import { api } from "@/features/booking/api";
import {
  estimatedPriceLabel,
  rewardAttachedLabel,
  rewardReadyLabel,
  stampProgressLabel,
} from "@/lib/loyalty-format";

type Snapshot = {
  currentStamps: number;
  stampsRequired: number;
  rewardAvailable: boolean;
  rewardAmountCents: number;
  attachedCents: number | null;
  paperMigrationAvailable: boolean;
};

export function LoyaltyControls({
  salonId,
  customerId,
  appointmentId,
  version,
  status,
  catalogCents,
  initial,
  onChanged,
  onError,
  onRebookWeeks,
}: {
  salonId: string;
  customerId?: string;
  appointmentId: string;
  version: number;
  status?: string;
  catalogCents: number;
  initial: Snapshot;
  onChanged?: () => Promise<void>;
  onError: (message: string) => void;
  onRebookWeeks?: (weeks: 2 | 3 | 4) => void;
}) {
  const [snap, setSnap] = useState(initial);
  const [currentVersion, setCurrentVersion] = useState(version);
  const [busy, setBusy] = useState(false);
  const open = status !== "completed" && status !== "cancelled" && status !== "no_show";
  const label = snap.rewardAvailable
    ? rewardReadyLabel(snap.rewardAmountCents)
    : stampProgressLabel(snap.currentStamps, snap.stampsRequired);

  async function paper(stampCount: number) {
    if (!customerId) return;
    setBusy(true);
    try {
      const body = await api<{ loyalty: Snapshot & { rewardAmountCents: number } }>("/api/loyalty/paper", {
        method: "POST",
        body: JSON.stringify({ salonId, customerId, stampCount }),
      });
      setSnap({
        currentStamps: body.loyalty.currentStamps,
        stampsRequired: body.loyalty.stampsRequired,
        rewardAvailable: body.loyalty.rewardAvailable,
        rewardAmountCents: body.loyalty.rewardAmountCents,
        attachedCents: body.loyalty.attachedCents,
        paperMigrationAvailable: body.loyalty.paperMigrationAvailable,
      });
      await onChanged?.();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Papierstempel konnten nicht übertragen werden.");
    } finally {
      setBusy(false);
    }
  }

  async function complete() {
    setBusy(true);
    try {
      const body = await api<{ version: number; loyalty: Snapshot | null }>(
        `/api/appointments/${appointmentId}/complete`,
        { method: "POST", body: JSON.stringify({ expectedVersion: currentVersion }) },
      );
      setCurrentVersion(body.version);
      if (body.loyalty) {
        setSnap({
          currentStamps: body.loyalty.currentStamps,
          stampsRequired: body.loyalty.stampsRequired,
          rewardAvailable: body.loyalty.rewardAvailable,
          rewardAmountCents: body.loyalty.rewardAmountCents,
          attachedCents: body.loyalty.attachedCents,
          paperMigrationAvailable: body.loyalty.paperMigrationAvailable,
        });
      }
      await onChanged?.();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Termin konnte nicht abgeschlossen werden.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2 border-t border-[#f0f2f5] pt-3">
      <p className="text-sm font-semibold text-[#1c1e21]" data-testid="loyalty-stamp-line">{label}</p>
      {snap.attachedCents ? (
        <>
          <p className="text-xs font-medium text-[#1c3a6e]" data-testid="loyalty-attached-badge">
            {rewardAttachedLabel(snap.attachedCents)}
          </p>
          <p className="text-sm font-semibold" data-testid="loyalty-price">
            {estimatedPriceLabel(catalogCents, snap.attachedCents)}
          </p>
        </>
      ) : null}
      {snap.paperMigrationAvailable && snap.currentStamps === 0 ? (
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4].map((count) => (
            <button
              key={count}
              type="button"
              disabled={busy}
              data-testid={`loyalty-paper-${count}`}
              onClick={() => void paper(count)}
              className="h-11 min-w-11 rounded-lg border border-[#e1e4ea] bg-white px-3 text-sm font-semibold"
            >
              +{count}
            </button>
          ))}
        </div>
      ) : null}
      {open ? (
        <button
          type="button"
          disabled={busy}
          data-testid="appointment-complete"
          onClick={() => void complete()}
          className="h-11 w-full rounded-lg bg-[#111827] px-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          {status === "arrived" ? "Eingecheckt → Abgeschlossen" : "Abgeschlossen"}
        </button>
      ) : null}
      {onRebookWeeks ? (
        <div className="flex flex-wrap gap-2">
          {([2, 3, 4] as const).map((weeks) => (
            <button
              key={weeks}
              type="button"
              data-testid={`rebook-weeks-${weeks}`}
              onClick={() => onRebookWeeks(weeks)}
              className="h-11 rounded-lg border border-[#e1e4ea] bg-white px-3 text-sm font-semibold"
            >
              +{weeks} Wo.
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function LoyaltyProfileCard({ salonId, customerId }: { salonId: string; customerId: string }) {
  const [label, setLabel] = useState("Stempel werden geladen …");
  const [paper, setPaper] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<{ loyalty: Snapshot & { paperMigrationAvailable: boolean; rewardAvailable: boolean; rewardAmountCents: number; currentStamps: number; stampsRequired: number } }>(
      `/api/loyalty?salonId=${encodeURIComponent(salonId)}&customerId=${encodeURIComponent(customerId)}`,
    )
      .then((body) => {
        if (cancelled) return;
        setPaper(body.loyalty.paperMigrationAvailable && body.loyalty.currentStamps === 0);
        setLabel(
          body.loyalty.rewardAvailable
            ? rewardReadyLabel(body.loyalty.rewardAmountCents)
            : stampProgressLabel(body.loyalty.currentStamps, body.loyalty.stampsRequired),
        );
      })
      .catch(() => {
        if (!cancelled) setLabel("Stempelkarte konnte nicht geladen werden.");
      });
    return () => {
      cancelled = true;
    };
  }, [salonId, customerId, busy]);

  return (
    <section className="rounded-xl border border-[#e2e5ea] bg-white p-6" data-testid="profile-loyalty-card">
      <h3 className="text-base font-semibold">Stempelkarte</h3>
      <p className="mt-2 text-lg font-semibold">{label}</p>
      <p className="mt-1 text-sm text-neutral-600">Der Bonus wird an der Kasse abgezogen. SalonFlow bucht kein Geld.</p>
      {paper ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {[1, 2, 3, 4].map((count) => (
            <button
              key={count}
              type="button"
              disabled={busy}
              className="h-11 min-w-11 rounded-lg border px-3 text-sm font-semibold"
              onClick={() => {
                setBusy(true);
                void api("/api/loyalty/paper", {
                  method: "POST",
                  body: JSON.stringify({ salonId, customerId, stampCount: count }),
                }).finally(() => setBusy(false));
              }}
            >
              Papier +{count}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
