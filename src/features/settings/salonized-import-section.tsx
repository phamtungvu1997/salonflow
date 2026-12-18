"use client";

import { useRef, useState } from "react";

import { api, ApiError } from "@/features/booking/api";

type Report = {
  dryRun: boolean;
  customers: number;
  appointments: number;
  errors: string[];
  unmappedStaff: string[];
  unmappedServices: string[];
  booked: number;
  historicalApplied: number;
  rewardsMinted: number;
};

export function SalonizedImportSection({ salonId }: { salonId: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function run(dryRun: boolean) {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Bitte eine CSV-Datei wählen.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const csv = await file.text();
      const body = await api<Report>("/api/import/salonized", {
        method: "POST",
        body: JSON.stringify({ salonId, csv, dryRun }),
      });
      setReport(body);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Import fehlgeschlagen.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-border bg-card p-4" data-testid="salonized-import">
      <h2 className="text-base font-semibold">Salonized-CSV</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Nur für die Inhaberin. Termine laufen über die Buchung. Ein Treue-Bonus wird aus der Historie nicht erzeugt.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-sm">
          Datei
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="mt-1 block min-h-11 text-sm" data-testid="salonized-csv" />
        </label>
        <button type="button" disabled={pending} className="min-h-11 rounded-md border border-border px-3 text-sm font-semibold" data-testid="salonized-dry-run" onClick={() => void run(true)}>
          Prüfen
        </button>
        <button type="button" disabled={pending} className="min-h-11 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground" data-testid="salonized-import-run" onClick={() => void run(false)}>
          Importieren
        </button>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-destructive">{error}</p> : null}
      {report ? (
        <div className="mt-3 text-sm" data-testid="salonized-import-report">
          <p>
            {report.dryRun ? "Prüfung" : "Import"}: {report.customers} Kundinnen, {report.appointments} Termine, {report.booked} gebucht, {report.historicalApplied} Besuchstage ohne Bonus, Belohnungen {report.rewardsMinted}.
          </p>
          {report.errors.length ? <p>Fehler: {report.errors.join(" ")}</p> : null}
          {report.unmappedStaff.length ? <p>Unbekannte Mitarbeiterinnen: {report.unmappedStaff.join(", ")}</p> : null}
          {report.unmappedServices.length ? <p>Unbekannte Leistungen: {report.unmappedServices.join(", ")}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
