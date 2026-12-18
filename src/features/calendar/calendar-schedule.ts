import type { CalendarAppointmentDetail } from "./appointment-detail-popover";
import type { BusyRange, ModalStaff } from "./appointment-modal/types";
import { isoWeekdayFromDate } from "./calendar-date";

export type CalendarAbsence = BusyRange & { id: string; date: string; reason: string };
export type CalendarView = "day" | "week" | "agenda";
export type ScheduleColumn = {
  key: string;
  date: string;
  team: ModalStaff[];
  appointments: CalendarAppointmentDetail[];
  absences: CalendarAbsence[];
};

export function columnsForRange(
  dates: string[],
  staff: ModalStaff[],
  appointments: CalendarAppointmentDetail[],
  absences: CalendarAbsence[],
): ScheduleColumn[] {
  const week = dates.length > 1;
  const columns: ScheduleColumn[] = week
    ? dates.map((date) => ({ key: date, date, team: staff, appointments: [], absences: [] }))
    : staff.map((member) => ({
        key: member.id, date: dates[0], team: [member], appointments: [], absences: [],
      }));
  const index = new Map(columns.map((column) => [column.key, column]));
  const staffIds = new Set(staff.map((member) => member.id));
  function columnFor(item: { staffId: string; date?: string }) {
    if (!staffIds.has(item.staffId)) return;
    const date = item.date ?? dates[0];
    if (!week && date !== dates[0]) return;
    return index.get(week ? date : item.staffId);
  }
  for (const appointment of appointments) {
    if (appointment.status !== "cancelled") columnFor(appointment)?.appointments.push(appointment);
  }
  for (const absence of absences) columnFor(absence)?.absences.push(absence);
  return columns;
}

export function utilizationLabel(shiftMinutes: number, bookedMinutes: number): string {
  if (shiftMinutes <= 0) return "Keine Schicht";
  const free = Math.max(0, shiftMinutes - bookedMinutes);
  const pct = Math.min(100, Math.round((bookedMinutes / shiftMinutes) * 100));
  const hours = Math.floor(free / 60);
  const minutes = free % 60;
  const freeLabel = hours > 0 ? `${hours}h ${minutes}m frei` : `${minutes}m frei`;
  return `${pct}% ausgelastet · ${freeLabel}`;
}

/** Place simultaneous appointments side by side; release lanes at the exclusive end. */
export function appointmentLanes(items: CalendarAppointmentDetail[]) {
  const sorted = [...items].sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id));
  const result: { item: CalendarAppointmentDetail; lane: number; width: number }[] = [];
  let ends: number[] = [];
  let clusterStart = 0;
  function finishCluster() {
    for (let i = clusterStart; i < result.length; i++) result[i].width = ends.length;
    clusterStart = result.length;
    ends = [];
  }
  for (const item of sorted) {
    if (ends.every((end) => end <= item.startMinute)) finishCluster();
    let lane = ends.findIndex((end) => end <= item.startMinute);
    if (lane === -1) lane = ends.length;
    ends[lane] = item.endMinute;
    result.push({ item, lane, width: 1 });
  }
  finishCluster();
  return result;
}

export function hasScheduleConflict(item: CalendarAppointmentDetail, column: ScheduleColumn) {
  const day = isoWeekdayFromDate(column.date);
  const employee = column.team.find((member) => member.id === item.staffId);
  return !employee?.shifts.some((s) => s.isoWeekday === day &&
    s.startMinute <= item.startMinute && s.endMinute >= item.endMinute) ||
    column.absences.some((a) => a.staffId === item.staffId &&
      a.startMinute < item.endMinute && a.endMinute > item.startMinute);
}

/** Display hints only. The booking transaction validates the complete treatment. */
export function columnSlots(column: ScheduleColumn, start: number, end: number, interval: number) {
  const weekday = isoWeekdayFromDate(column.date);
  const schedules = column.team.map((member) => ({
    member,
    shifts: member.shifts.filter((shift) => shift.isoWeekday === weekday),
    busy: [...column.appointments, ...column.absences].filter((item) => item.staffId === member.id),
  }));
  const slots = [];
  for (let minute = start; minute < end; minute += interval) {
    const onDuty = schedules.filter(({ shifts }) =>
      shifts.some((s) => s.startMinute <= minute && minute < s.endMinute));
    const suggestion = onDuty.find(({ busy }) =>
      !busy.some((item) => item.startMinute <= minute && minute < item.endMinute));
    slots.push({ minute, scheduled: onDuty.length > 0, member: suggestion?.member });
  }
  return slots;
}
