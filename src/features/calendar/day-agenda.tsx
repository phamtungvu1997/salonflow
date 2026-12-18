"use client";

import { CalendarPlus, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { CalendarAppointmentDetail } from "./appointment-detail-popover";
import { minutesLabel } from "./calendar-date";
import { hasScheduleConflict, type ScheduleColumn } from "./calendar-schedule";

const statusLabels: Record<string, string> = {
  booked: "Gebucht", confirmed: "Bestätigt", arrived: "Eingetroffen",
  in_progress: "In Behandlung", completed: "Abgeschlossen", no_show: "Nicht erschienen",
};
const filters = ["Alle", "Gruppen", "Zeitkonflikte"] as const;

export function DayAgenda({ columns, onOpen, onRebook }: {
  columns: ScheduleColumn[];
  onOpen: (item: CalendarAppointmentDetail, anchor: HTMLElement) => void;
  onRebook: (item: CalendarAppointmentDetail) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<typeof filters[number]>("Alle");
  const rows = useMemo(() => columns.flatMap((column) =>
    column.appointments.map((item) => {
      const member = column.team.find((person) => person.id === item.staffId) ?? column.team[0];
      return { item, member, conflict: hasScheduleConflict(item, column) };
    }),
  ).sort((a, b) => a.item.startMinute - b.item.startMinute ||
    a.member.displayName.localeCompare(b.member.displayName, "de")), [columns]);
  const term = search.trim().toLocaleLowerCase("de");
  const shown = rows.filter(({ item, member, conflict }) => {
    if (filter === "Gruppen" && !item.bookingGroupId) return false;
    if (filter === "Zeitkonflikte" && !conflict) return false;
    return [item.customerName, item.serviceName, member.displayName, minutesLabel(item.startMinute)]
      .some((text) => text.toLocaleLowerCase("de").includes(term));
  });

  return (
    <section aria-label="Tagesliste" data-testid="day-agenda"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground">
      <div className="flex flex-wrap items-center gap-2 border-b p-2">
        <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-md border px-3 sm:max-w-sm">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
            aria-label="Tagesliste durchsuchen" placeholder="Name, Behandlung, Team oder Uhrzeit"
            className="min-w-0 flex-1 bg-transparent text-sm" />
          {search && <button aria-label="Suche löschen" onClick={() => setSearch("")}><X className="size-4" /></button>}
        </div>
        <div className="flex gap-1">
          {filters.map((name) => (
            <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}
              className="h-10 rounded-md px-2.5 text-xs font-semibold hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {name}
            </button>
          ))}
        </div>
        <span role="status" className="ml-auto px-2 text-xs tabular-nums text-muted-foreground">
          {shown.length} von {rows.length}
        </span>
      </div>
      {!shown.length && <p className="mt-4 px-4 pb-4 text-sm text-muted-foreground">
        {rows.length ? "Keine passenden Termine. Suche oder Filter ändern." : "Keine Termine für diese Auswahl."}
      </p>}
      <ul className="min-h-0 flex-1 divide-y overflow-auto">
        {shown.map(({ item, member, conflict }) => (
          <li key={item.id} className="flex items-center gap-1 px-2 hover:bg-muted/60">
            <button type="button" data-testid={`agenda-${item.id}`}
              onClick={(event) => onOpen(item, event.currentTarget)}
              className="grid min-w-0 flex-1 grid-cols-[6rem_1fr] items-center gap-x-3 gap-y-1 px-1 py-3 text-left text-sm md:grid-cols-[7rem_1fr_1fr_10rem]">
              <span className="font-semibold tabular-nums">{minutesLabel(item.startMinute)}–{minutesLabel(item.endMinute)}</span>
              <span className="truncate font-semibold">{item.customerName}
                {item.bookingGroupId && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">Gruppe · {item.groupGuestCount}</span>}
              </span>
              <span className="truncate text-xs md:text-sm">{item.serviceName}</span>
              <span className="flex items-center gap-1.5 truncate text-xs">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: member.color }} />
                {member.displayName}
              </span>
              <span className="col-span-full text-xs text-muted-foreground md:col-start-2">
                {statusLabels[item.status ?? "booked"] ?? "Termin"}
                {conflict && <strong className="ml-2 text-destructive">Zeitkonflikt · Schicht oder Abwesenheit prüfen</strong>}
              </span>
            </button>
            {item.customerId && item.customerName !== "Walk-in" && (
              <button type="button" aria-label={`Folgetermin für ${item.customerName}`} onClick={() => onRebook(item)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md border px-2 text-xs font-semibold hover:bg-card">
                <CalendarPlus className="size-4" aria-hidden /><span className="hidden lg:inline">Folgetermin</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
