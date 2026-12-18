"use client";

import { FormEvent, useEffect, useState } from "react";

import { api } from "@/features/booking/api";

type Formula = { formulaColor: string | null; formulaNotes: string | null };

export function FormulaCard({ salonId, customerId }: { salonId: string; customerId: string }) {
  const [formula, setFormula] = useState<Formula>({ formulaColor: "", formulaNotes: "" });
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<Formula>(`/api/customers/${customerId}/formula?salonId=${encodeURIComponent(salonId)}`)
      .then((body) => {
        if (!cancelled) {
          setFormula({
            formulaColor: body.formulaColor ?? "",
            formulaNotes: body.formulaNotes ?? "",
          });
        }
      })
      .catch(() => {
        if (!cancelled) setMessage("Formel konnte nicht geladen werden.");
      });
    return () => {
      cancelled = true;
    };
  }, [customerId, salonId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    try {
      await api(`/api/customers/${customerId}/formula`, {
        method: "PATCH",
        body: JSON.stringify({
          salonId,
          formulaColor: formula.formulaColor,
          formulaNotes: formula.formulaNotes,
        }),
      });
      setMessage("Formel gespeichert.");
    } catch {
      setMessage("Formel konnte nicht gespeichert werden.");
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} className="rounded-xl border border-[#e2e5ea] bg-white p-4 shadow-xs" data-testid="formula-card">
      <h3 className="text-[13px] font-bold text-[#1c1e21]">Nagel-Formel</h3>
      <label className="mt-3 block text-xs font-medium text-[#6a6f76]">
        Farbe
        <input
          value={formula.formulaColor ?? ""}
          onChange={(event) => setFormula((current) => ({ ...current, formulaColor: event.target.value }))}
          className="mt-1 h-11 w-full rounded-md border border-[#e1e4ea] px-3 text-sm"
          data-testid="formula-color"
        />
      </label>
      <label className="mt-2 block text-xs font-medium text-[#6a6f76]">
        Notiz
        <textarea
          value={formula.formulaNotes ?? ""}
          onChange={(event) => setFormula((current) => ({ ...current, formulaNotes: event.target.value }))}
          className="mt-1 min-h-11 w-full rounded-md border border-[#e1e4ea] px-3 py-2 text-sm"
          data-testid="formula-notes"
        />
      </label>
      <button type="submit" className="mt-2 min-h-11 rounded-md border border-[#e1e4ea] px-3 text-sm font-semibold">
        Formel speichern
      </button>
      {message ? <p className="mt-2 text-xs text-[#5a6068]">{message}</p> : null}
    </form>
  );
}
