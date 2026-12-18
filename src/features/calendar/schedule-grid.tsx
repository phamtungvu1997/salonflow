"use client";

import type { ComponentProps, RefObject } from "react";
import { isoWeekdayFromDate, minutesLabel } from "./calendar-date";
import { utilizationLabel } from "./calendar-schedule";
import type { DragTargetProposal, classifyDropAvailability } from "./calendar-drag-geometry";
import type { CalendarAppointmentDetail } from "./appointment-detail-popover";
import type { ScheduleColumn } from "./calendar-schedule";
import { firstMinute, lastMinute, rowHeight, ScheduleTrack } from "./schedule-track";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentProps<typeof ScheduleTrack>, "column" | "draggingId"> & {
  columns: ScheduleColumn[];
  scroller: RefObject<HTMLDivElement | null>;
  weekNum: number;
  today: string;
  focusId: string | null;
  onFocusStaff: (id: string | null) => void;
  nowMinute: number;
  onDay: (date: string) => void;
  onList: (date: string) => void;
  drag: {
    appointment: CalendarAppointmentDetail;
    proposal: DragTargetProposal | null;
    availability: ReturnType<typeof classifyDropAvailability> | null;
  } | null;
};

const dateFormat = new Intl.DateTimeFormat("de-DE", {
  weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC",
});

export function ScheduleGrid({
  columns, scroller, weekNum, today, nowMinute, onDay, onList, focusId, onFocusStaff, drag, ...track
}: Props) {
  const { week, interval } = track;
  const target = drag?.proposal;
  const targetIndex = columns.findIndex((column) => column.key === target?.staffId);
  const nowIndex = columns.findIndex((column) => column.date === today);
  const nowVisible = nowIndex >= 0 && nowMinute >= firstMinute && nowMinute < lastMinute;
  const y = (minute: number) => (minute - firstMinute) * rowHeight / interval;
  const hours = Array.from({ length: (lastMinute - firstMinute) / interval }, (_, idx) => firstMinute + idx * interval);
  const corner = "sticky left-0 z-30 flex items-center justify-center border-b bg-card text-[11px] font-semibold text-muted-foreground";
  return (
    <div ref={scroller} className={cn("min-h-0 flex-1 overflow-auto rounded-lg border bg-card", drag && "select-none cursor-grabbing")}
      data-testid={week ? "calendar-week-grid" : "calendar-day-grid"}>
      <div className="relative grid" style={{
        gridTemplateColumns: `56px repeat(${columns.length}, minmax(${week ? 150 : 124}px, 1fr))`,
        gridTemplateRows: "32px 24px auto",
      }}>
        <div className={cn(corner, "top-0")}>KW {weekNum}</div>
        {columns.map((column) => {
          const header = "sticky top-0 z-20 flex min-w-0 items-center justify-center gap-1.5 border-b border-l bg-card px-2 text-xs font-semibold";
          if (week) return (
            <button key={column.key} type="button" data-testid={`week-day-header-${column.date}`}
              className={cn(header, "hover:bg-muted", column.date === today && "text-primary underline underline-offset-4")}
              onClick={() => onDay(column.date)}>
              {dateFormat.format(new Date(`${column.date}T12:00Z`))}
            </button>
          );
          const member = column.team[0];
          return (
            <button key={column.key} type="button" data-testid={`column-${member.id}`}
              aria-pressed={focusId === member.id}
              title={focusId === member.id ? "Alle anzeigen" : `Nur ${member.displayName} anzeigen`}
              onClick={() => onFocusStaff(focusId === member.id ? null : member.id)}
              className={cn(header, "hover:bg-muted", target?.staffId === member.id && "bg-accent")}>
              <span className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-[#1c1e21]"
                style={{ backgroundColor: member.color }}>
                {member.displayName.split(" ").map((part) => part[0]).join("").slice(0, 2)}
              </span>
              <span className="truncate">{member.displayName}</span>
              {member.otherSalonName ? (
                <span className="truncate text-[10px] font-medium text-[#8d1b12]">auch {member.otherSalonName}</span>
              ) : null}
              {focusId === member.id && <span className="text-[11px] text-muted-foreground">· Alle anzeigen</span>}
            </button>
          );
        })}
        <div className={cn(corner, "top-8")}>Termine</div>
        {columns.map(({ key, date, appointments }) => {
          const count = appointments.length;
          const text = `${count} ${count === 1 ? "Termin" : "Termine"}`;
          const label = "sticky top-8 z-20 border-b border-l bg-muted text-center text-[11px] font-medium tabular-nums";
          return week ? (
            <button key={key} data-testid={`schedule-count-${key}`} type="button" title="Tagesliste öffnen"
              onClick={() => onList(date)} className={cn(label, "hover:underline")}>{text}</button>
          ) : (
            <span key={key} className={cn(label, "leading-tight")}>
              <span data-testid={`schedule-count-${key}`}>{text}</span>
              <span data-testid={`schedule-utilization-${key}`} className="block text-[10px] font-normal">
                {utilizationLabel(
                  (columns.find((column) => column.key === key)?.team[0]?.shifts ?? [])
                    .filter((shift) => shift.isoWeekday === isoWeekdayFromDate(date))
                    .reduce((sum, shift) => sum + shift.endMinute - shift.startMinute, 0),
                  appointments.reduce((sum, item) => sum + Math.max(0, item.endMinute - item.startMinute), 0),
                )}
              </span>
            </span>
          );
        })}
        <div className="sticky left-0 z-10 bg-card">
          {hours.map((minute) => (
            <div key={minute} data-time-axis-row={minutesLabel(minute)} style={{ height: rowHeight }}
              className={cn("border-t pr-2 text-right text-[10px] tabular-nums",
                minute % 60 === 0 ? "font-semibold" : "border-border/40 text-muted-foreground")}>
              {minutesLabel(minute)}
            </div>
          ))}
          {nowVisible && <span data-testid="current-time-badge" style={{ top: y(nowMinute) }}
            className="absolute right-1 -translate-y-1/2 rounded bg-[#ac354d] px-1 text-[10px] font-semibold text-white">{minutesLabel(nowMinute)}</span>}
        </div>
        {columns.map((column) => (
          <ScheduleTrack key={column.key} {...track} column={column} draggingId={drag?.appointment.id} />
        ))}
        {nowVisible && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-[5] border-t border-[#cd485f]"
          style={{ gridRow: 3, gridColumn: week ? `${nowIndex + 2} / span 1` : "2 / -1", top: y(nowMinute) }} />}
        {drag && target && targetIndex >= 0 && (
          <div data-testid="calendar-drag-preview" data-target-staff-id={target.staffId}
            data-target-start={minutesLabel(target.startMinute)} data-target-end={minutesLabel(target.endMinute)}
            data-availability-kind={drag.availability?.kind ?? "available"}
            className={cn("pointer-events-none absolute inset-x-0.5 z-[6] flex flex-col overflow-hidden rounded p-1 text-[11px] text-[#1c1e21] shadow-lg ring-2",
              drag.availability?.kind === "hard_conflict" ? "ring-red-700" :
              drag.availability?.kind === "soft_unavailable" ? "ring-amber-600" : "ring-foreground")}
            style={{ gridColumn: `${targetIndex + 2} / span 1`, gridRow: 3, top: y(target.startMinute),
              height: y(target.endMinute) - y(target.startMinute), backgroundColor: target.staffColor }}>
            <span data-testid="calendar-drag-preview-time">{minutesLabel(target.startMinute)} - {minutesLabel(target.endMinute)}</span>
            <strong>{drag.appointment.customerName}</strong>
            <span>{drag.appointment.serviceName}</span>
            {drag.availability && drag.availability.kind !== "available" && (
              <span data-testid="calendar-drag-preview-warning" className="font-semibold text-red-800">{drag.availability.reason}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
