"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/features/booking/api";
import { berlinToday, formatLongDate, minutesLabel } from "@/features/calendar/calendar-date";
import { estimatedPriceLabel, rewardAttachedLabel } from "@/lib/loyalty-format";
import { useSalon } from "@/features/salons/salon-context";

const statusLabels: Record<string, string> = {
  booked: "Gebucht",
  confirmed: "Bestätigt",
  arrived: "Eingetroffen",
  in_progress: "In Behandlung",
  completed: "Abgeschlossen",
  no_show: "Nicht erschienen",
  cancelled: "Storniert",
};

type SheetStaff = { id: string; displayName: string };

type SheetAppointment = {
  id: string;
  staffId: string;
  customerName: string;
  serviceName: string;
  startMinute: number;
  endMinute: number;
  status?: string;
  priceCents?: number;
  loyaltyAttachedCents?: number | null;
};

export function DaySheet() {
  const { activeSalon } = useSalon();
  const [date, setDate] = useState(berlinToday);
  const [attempt, setAttempt] = useState(0);
  const [staff, setStaff] = useState<SheetStaff[]>([]);
  const [appointments, setAppointments] = useState<SheetAppointment[]>([]);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    const salonId = activeSalon?.id;
    if (!salonId) return;
    const controller = new AbortController();
    setPhase("loading");
    api<{ staff: SheetStaff[]; appointments: SheetAppointment[] }>(
      `/api/calendar?salonId=${encodeURIComponent(salonId)}&date=${encodeURIComponent(date)}`,
      { signal: controller.signal },
    )
      .then((body) => {
        if (controller.signal.aborted) return;
        setStaff(body.staff);
        setAppointments(body.appointments);
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          window.location.replace("/anmelden");
          return;
        }
        setPhase("error");
      });
    return () => controller.abort();
  }, [activeSalon?.id, date, attempt]);

  const staffNames = useMemo(
    () => new Map(staff.map((member) => [member.id, member.displayName])),
    [staff],
  );
  const rows = useMemo(
    () =>
      [...appointments].sort(
        (a, b) =>
          a.startMinute - b.startMinute || a.customerName.localeCompare(b.customerName, "de"),
      ),
    [appointments],
  );

  return (
    <section
      aria-label="Tagesblatt"
      className="day-sheet mx-auto flex w-full max-w-4xl flex-col gap-4"
      data-testid="day-sheet"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl tracking-tight text-salon-ink">Tagesblatt</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {activeSalon?.name ?? "Salon"} · {formatLongDate(date)}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="no-print text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Datum
            <input
              type="date"
              value={date}
              data-testid="day-sheet-date"
              onChange={(event) => {
                const next = event.target.value;
                if (/^\d{4}-\d{2}-\d{2}$/.test(next)) setDate(next);
              }}
              className="mt-1 block h-9 rounded-md border border-input bg-card px-2 text-sm normal-case tracking-normal text-foreground"
            />
          </label>
          <Button
            type="button"
            className="no-print h-11"
            data-testid="day-sheet-complete-open"
            onClick={() => {
              const salon = activeSalon?.id;
              if (!salon) return;
              void api<{ completed: number }>("/api/appointments/complete-day", {
                method: "POST",
                body: JSON.stringify({ salonId: salon, date }),
              }).then(() => setAttempt((value) => value + 1));
            }}
          >
            Offene Besuche abschließen
          </Button>
          <Button
            type="button"
            className="no-print"
            data-testid="day-sheet-print"
            onClick={() => window.print()}
          >
            Drucken
          </Button>
        </div>
      </div>

      {phase === "loading" ? (
        <p role="status" className="text-sm text-muted-foreground">
          Tagesblatt wird geladen …
        </p>
      ) : null}
      {phase === "error" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          <p>Das Tagesblatt konnte nicht geladen werden.</p>
          <button type="button" className="no-print underline" onClick={() => setAttempt((value) => value + 1)}>
            Erneut versuchen
          </button>
        </div>
      ) : null}
      {phase === "ready" && rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Keine Termine an diesem Tag.</p>
      ) : null}
      {phase === "ready" && rows.length > 0 ? (
        <>
          <p className="text-xs tabular-nums text-muted-foreground">{rows.length} Termine</p>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">Uhrzeit</th>
                <th scope="col" className="py-2 pr-3 font-medium">Kunde</th>
                <th scope="col" className="py-2 pr-3 font-medium">Leistung</th>
                <th scope="col" className="py-2 pr-3 font-medium">Mitarbeiter</th>
                <th scope="col" className="py-2 pr-3 font-medium">Hinweis</th>
                <th scope="col" className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-border">
                  <td className="py-1.5 pr-3 tabular-nums">
                    {minutesLabel(row.startMinute)}–{minutesLabel(row.endMinute)}
                  </td>
                  <td className="py-1.5 pr-3">{row.customerName}</td>
                  <td className="py-1.5 pr-3">{row.serviceName}</td>
                  <td className="py-1.5 pr-3">{staffNames.get(row.staffId) ?? "—"}</td>
                  <td className="py-1.5 pr-3" data-testid={`day-sheet-loyalty-${row.id}`}>
                    {row.loyaltyAttachedCents ? (
                      <>
                        <div>{rewardAttachedLabel(row.loyaltyAttachedCents)}</div>
                        {row.priceCents ? (
                          <div>{estimatedPriceLabel(row.priceCents, row.loyaltyAttachedCents)}</div>
                        ) : null}
                      </>
                    ) : "—"}
                  </td>
                  <td className="py-1.5">{statusLabels[row.status ?? "booked"] ?? "Termin"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </section>
  );
}
