import { expect, it } from "vitest";
import { availabilitySlots } from "./appointment-modal/availability";
import { appointmentLanes, columnSlots, columnsForRange, hasScheduleConflict } from "./calendar-schedule";

const monday = "2026-11-09";
const tuesday = "2026-11-10";
const shifts = [
  { isoWeekday: 1, startMinute: 780, endMinute: 840 },
  { isoWeekday: 1, startMinute: 540, endMinute: 600 },
];
const team = ["a", "b"].map((id) => ({ id, displayName: id, color: "#fff", shifts }));
const visit = (id: string, startMinute: number, endMinute: number, staffId = "a") => ({
  id, startMinute, endMinute, staffId, customerName: "Test", serviceName: "Gel", version: 1, date: monday,
});
const absence = { id: "off", date: monday, staffId: "b", startMinute: 550, endMinute: 560, reason: "Pause" };

it("counts only active visits for the date and visible staff, including an empty day", () => {
  const visits = [
    visit("1", 540, 570), visit("2", 540, 570, "b"),
    { ...visit("3", 580, 600), status: "cancelled" },
    { ...visit("4", 540, 570), date: "2026-11-11" },
  ];
  const week = columnsForRange([monday, tuesday], team.slice(0, 1), visits, [absence]);
  expect(week.map((column) => column.appointments.map((item) => item.id))).toEqual([["1"], []]);
  expect(week[0].absences).toEqual([]);
  expect(columnsForRange([monday], team, visits, []).map((c) => c.appointments.length)).toEqual([1, 1]);
});

it("shows parallel treatments without covering each other, reuses lanes at a boundary", () => {
  const lanes = appointmentLanes([
    visit("d", 615, 645), visit("b", 540, 565), visit("a", 540, 615), visit("c", 565, 600),
  ]);
  expect(lanes.map(({ item, lane, width }) => [item.id, lane, width])).toEqual([
    ["a", 0, 2], ["b", 1, 2], ["c", 1, 2], ["d", 0, 1],
  ]);
});

it("finds an on-duty alternative in week view and respects short absences and shift gaps", () => {
  const [column] = columnsForRange([monday, tuesday], team, [visit("1", 540, 560)], [absence]);
  expect(columnSlots(column, 540, 570, 10).map((slot) => slot.member?.id)).toEqual(["b", undefined, "a"]);
  expect(columnSlots(column, 600, 620, 10).every((slot) => !slot.scheduled)).toBe(true);
  expect(hasScheduleConflict(visit("2", 540, 550, "b"), column)).toBe(false);
  expect(hasScheduleConflict(visit("2", 540, 555, "b"), column)).toBe(true);
  expect(hasScheduleConflict(visit("3", 595, 615), column)).toBe(true);
});

it("suggests complete treatments in both shifts, with no duplicates or break crossings", () => {
  const slots = availabilitySlots({
    shifts: [...shifts, shifts[1]], weekday: 1, busy: [absence], staffId: "b",
    interval: 10, durationMinutes: 40,
  });
  expect(slots.map((slot) => [slot.start, slot.free])).toEqual([
    ["09:00", false], ["09:10", false], ["09:20", true],
    ["13:00", true], ["13:10", true], ["13:20", true],
  ]);
});
