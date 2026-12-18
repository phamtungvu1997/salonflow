"use client";

import { useEffect, useState } from "react";
import { api } from "@/features/booking/api";

type Conflict = { id: string; externalRef: string | null };

export function ReceptionTools({ salonId }: { salonId: string }) {
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<{ conflicts: Conflict[] }>(`/api/integrations/treatwell/conflicts?salonId=${salonId}`)
      .then((body) => {
        if (!cancelled) setConflicts(body.conflicts);
      })
      .catch(() => {
        if (!cancelled) setConflicts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [salonId]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.key.toLowerCase() === "t" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function resolve(conflictId: string) {
    await api("/api/integrations/treatwell/conflicts", {
      method: "POST",
      body: JSON.stringify({ salonId, conflictId, resolution: "CONTACTED" }),
    });
    setConflicts((current) => current.filter((item) => item.id !== conflictId));
  }

  return (
    <div className="mb-2 space-y-2">
      {conflicts.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#8d1b12] px-3 py-2 text-sm text-white" data-testid="treatwell-conflict-banner">
          <strong>Treatwell-Konflikt sofort prüfen!</strong>
          <button type="button" className="min-h-11 rounded bg-white px-3 font-semibold text-[#8d1b12]" onClick={() => void resolve(conflicts[0].id)}>
            Als kontaktiert markieren
          </button>
        </div>
      ) : null}
      <button type="button" data-testid="treatwell-entry" className="min-h-11 rounded-md border bg-card px-3 text-sm font-semibold" onClick={() => setOpen(true)}>
        Treatwell eintragen
      </button>
      {open ? (
        <form
          className="flex flex-wrap gap-2 rounded-md border bg-card p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            await api("/api/integrations/treatwell/inbound", {
              method: "POST",
              body: JSON.stringify({ salonId, text: String(form.get("text") ?? "") }),
            });
            setOpen(false);
            const body = await api<{ conflicts: Conflict[] }>(`/api/integrations/treatwell/conflicts?salonId=${salonId}`);
            setConflicts(body.conflicts);
          }}
        >
          <textarea name="text" required className="min-h-24 min-w-64 flex-1 rounded border p-2 text-sm" placeholder="Treatwell-Text einfügen" />
          <button type="submit" className="min-h-11 rounded bg-primary px-3 text-sm font-semibold text-primary-foreground">Speichern</button>
        </form>
      ) : null}
    </div>
  );
}
