import { minutesLabel } from "@/features/calendar/calendar-date";

import type { BusyRange, ShiftWindow } from "./types";

export type AvailabilitySlot = {
  start: string;
  end: string;
  startMinute: number;
  free: boolean;
};

/** Each suggestion must fit one whole shift. The server still decides the write. */
export function availabilitySlots(input: {
  shifts: ShiftWindow[];
  weekday: number;
  durationMinutes: number;
  busy: BusyRange[];
  staffId: string;
  interval?: number;
}): AvailabilitySlot[] {
  const interval = input.interval ?? 15;
  if (input.durationMinutes < 5 || !Number.isInteger(interval) || interval < 1) return [];
  const slots = new Map<number, AvailabilitySlot>();
  const busy = input.busy.filter((item) => item.staffId === input.staffId);
  for (const shift of input.shifts) {
    if (shift.isoWeekday !== input.weekday) continue;
    for (let minute = shift.startMinute; minute + input.durationMinutes <= shift.endMinute; minute += interval) {
      const end = minute + input.durationMinutes;
      slots.set(minute, {
        start: minutesLabel(minute),
        end: minutesLabel(end),
        startMinute: minute,
        free: !busy.some((item) => minute < item.endMinute && end > item.startMinute),
      });
    }
  }
  return [...slots.values()].sort((a, b) => a.startMinute - b.startMinute);
}
