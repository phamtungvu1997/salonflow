"use client";

import { memo, useMemo, type PointerEvent } from "react";
import { Lock, Pin } from "lucide-react";
import { rewardAttachedLabel } from "@/lib/loyalty-format";
import type { CalendarAppointmentDetail } from "./appointment-detail-popover";
import { minutesLabel } from "./calendar-date";
import {
  appointmentLanes, columnSlots, hasScheduleConflict,
  type CalendarAbsence, type ScheduleColumn,
} from "./calendar-schedule";
import { cn } from "@/lib/utils";

export const firstMinute = 8 * 60;
export const lastMinute = 21 * 60;
export const rowHeight = 28;

type Props = {
  column: ScheduleColumn;
  week: boolean;
  interval: number;
  draggingId?: string;
  onDrag: (event: PointerEvent<HTMLButtonElement>, item: CalendarAppointmentDetail, color: string) => void;
  onOpen: (item: CalendarAppointmentDetail, anchor: HTMLElement) => void;
  onCreate: (staffId: string, time: string, date: string) => void;
  onAbsence: (absence: CalendarAbsence, anchor: HTMLElement) => void;
};

export const ScheduleTrack = memo(function ScheduleTrack({
  column, week, interval, draggingId, onDrag, onOpen, onCreate, onAbsence,
}: Props) {
  const slots = useMemo(() => columnSlots(column, firstMinute, lastMinute, interval), [column, interval]);
  const lanes = useMemo(() => appointmentLanes(column.appointments), [column]);
  const px = (minutes: number) => minutes * rowHeight / interval;
  function position(start: number, end: number) {
    return {
      top: px(start - firstMinute) + 1,
      height: Math.max(1, px(end - start) - 2),
    };
  }
  return (
    <div className="relative isolate overflow-hidden border-l border-border bg-card">
      {slots.map(({ minute, scheduled, member }) => {
        const time = minutesLabel(minute);
        return (
          <button key={minute} type="button" disabled={!member}
            aria-label={`${week ? column.date : column.team[0].displayName} ${time}`}
            data-testid={week ? `week-slot-${column.date}-${time}` : `slot-${column.key}-${time}`}
            onClick={() => member && onCreate(member.id, time, column.date)}
            className={cn("block w-full border-t enabled:hover:bg-accent/60",
              minute % 60 ? "border-border/40" : "border-border",
              !scheduled && "unavailable-hatch")}
            style={{ height: rowHeight }}
          />
        );
      })}
      {!week && column.absences.filter((absence) =>
        absence.startMinute < lastMinute && absence.endMinute > firstMinute,
      ).map((absence) => (
        <button key={absence.id} type="button" data-testid={`absence-${absence.id}`}
          onClick={(event) => onAbsence(absence, event.currentTarget)}
          style={position(Math.max(firstMinute, absence.startMinute), Math.min(lastMinute, absence.endMinute))}
          className="unavailable-hatch absolute inset-x-0.5 flex flex-col overflow-hidden rounded border-l-[3px] border-[#d97775] bg-[#fce8e6] px-1.5 py-1 text-left text-[10px] leading-tight text-[#5c2b29]">
          <span>{minutesLabel(absence.startMinute)} - {minutesLabel(absence.endMinute)}</span>
          <strong>{absence.reason}</strong>
          <span>{column.team[0].displayName.split(" ")[0]} ist nicht verfügbar</span>
          <Lock className="absolute bottom-1 right-1 size-3" aria-hidden />
        </button>
      ))}
      {lanes.map(({ item, lane, width }) => {
        const member = column.team.find((s) => s.id === item.staffId)!;
        const range = `${minutesLabel(item.startMinute)} - ${minutesLabel(item.endMinute)}`;
        const conflict = hasScheduleConflict(item, column);
        const compact = px(item.endMinute - item.startMinute) < 40;
        const title = `${range} · ${item.customerName} · ${item.serviceName} · ${member.displayName}`;
        return (
          <button key={item.id} type="button" title={title}
            data-testid={`${week ? "week-" : ""}appointment-${item.id}`}
            data-staff-id={member.id} data-start-minute={item.startMinute} data-end-minute={item.endMinute}
            data-dragging={draggingId === item.id ? "true" : "false"}
            onPointerDown={week ? undefined : (event) => onDrag(event, item, member.color)}
            onClick={(event) => onOpen(item, event.currentTarget)}
            style={{
              ...position(item.startMinute, item.endMinute),
              left: `calc(${100 * lane / width}% + 1px)`,
              width: `calc(${100 / width}% - 2px)`,
              backgroundColor: member.color,
            }}
            className={cn(
              "absolute flex select-none flex-col overflow-hidden rounded-[4px] border-l-[3px] border-black/20 px-1.5 text-left text-[11px] leading-tight text-[#1c1e21] hover:z-10 hover:shadow-md focus-visible:z-10",
              compact ? "flex-row items-center gap-1" : "py-1",
              !week && "cursor-grab active:cursor-grabbing",
              draggingId === item.id && "opacity-45 ring-1 ring-dashed ring-foreground",
              conflict && "border-[#b42318]",
            )}>
            <span className="max-w-full shrink-0 truncate text-[10px] font-medium">{range}</span>
            <strong className="max-w-full shrink-0 truncate">{item.customerName}</strong>
            {item.source ? (
              <span className="w-fit shrink-0 rounded-sm bg-white/70 px-1 text-[10px] font-semibold">
                {item.source === "treatwell" ? "Treatwell" : item.source === "online" ? "Online" : item.source === "walk-in" ? "Walk-in" : "Desk"}
              </span>
            ) : null}
            {(item.noShowCount ?? 0) > 0 ? (
              <span className="text-[10px] font-semibold">⚠️ {item.noShowCount}x Nicht erschienen</span>
            ) : null}
            {item.technicianPreference === "requested" ? (
              <span data-testid={`appointment-requested-${item.id}`} className="inline-flex items-center gap-0.5 text-[10px] font-semibold">
                <Pin className="h-3 w-3" aria-hidden /> Wunsch
              </span>
            ) : null}
            {item.loyaltyAttachedCents ? (
              <span data-testid={`appointment-loyalty-badge-${item.id}`} className="max-w-full truncate text-[10px] font-semibold">
                {rewardAttachedLabel(item.loyaltyAttachedCents)}
              </span>
            ) : null}
            {item.bookingGroupId && (
              <span data-testid={`appointment-group-badge-${item.id}`} className="w-fit shrink-0 rounded-sm bg-white/70 px-1 text-[10px] font-semibold">
                Gruppe{item.groupGuestCount ? ` · ${item.groupGuestCount}` : ""}
              </span>
            )}
            <span className="max-w-full shrink-0 truncate text-[10px]">{item.serviceName}</span>
            {week && <span className="max-w-full truncate text-[10px]">{member.displayName}</span>}
            {conflict && <span data-testid={`appointment-unavailable-note-${item.id}`}
              className="text-[10px] font-semibold text-[#8d1b12]">{member.displayName.split(" ")[0]} ist nicht verfügbar</span>}
            {item.status === "no_show" && <span className="text-[10px] font-semibold">Nicht erschienen</span>}
          </button>
        );
      })}
    </div>
  );
});
