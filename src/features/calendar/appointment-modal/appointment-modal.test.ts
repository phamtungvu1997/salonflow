// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, expect, it, vi } from "vitest";

import { AppointmentModal } from "./appointment-modal";

const staff = [{
  id: "staff-demo", displayName: "Demo", color: "#fff",
  shifts: [{ isoWeekday: 1, startMinute: 540, endMinute: 660 }],
}];
const services = [{
  id: "service-demo", name: "Test", staffIds: [staff[0].id], durationMinutes: 30, priceCents: 1500,
}];
const conflict = () => Response.json(
  { code: "conflict", error: "Die Zeit ist bereits belegt." },
  { status: 409 },
);

function openModal() {
  const onBooked = vi.fn(async () => {});
  const post = vi.fn<(path: string, body: Record<string, unknown>) => Promise<Response>>();
  const calendar = vi.fn(() => Response.json({ staff, appointments: [] }));
  const search = vi.fn(() => Response.json({ customers: [] }));
  // Vitest uses classic JSX for the imported Next components.
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") return post(path, JSON.parse(String(init.body)));
    if (path.startsWith("/api/calendar?")) return calendar();
    if (path.startsWith("/api/customers?")) return search();
    if (path.startsWith("/api/resources?")) return Response.json({ resources: [] });
    if (path.startsWith("/api/services?")) return Response.json({ services });
    throw new Error(`Unexpected request: ${path}`);
  });
  render(React.createElement(AppointmentModal, {
    salonId: "salon-demo",
    initialDate: "2026-11-09",
    initialStart: "09:00",
    initialStaffId: staff[0].id,
    initialStaff: staff,
    services,
    onClose: vi.fn(),
    onBooked,
  }));
  return { post, onBooked, calendar, search };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const fill = (id: string, value: string) =>
  fireEvent.change(screen.getByTestId(id), { target: { value } });

it("SF-047 locks immediately and retries an unconfirmed single booking with the same customer and key", async () => {
  const { post, onBooked } = openModal();
  post.mockResolvedValueOnce(Response.json({ customerId: "customer-demo" }))
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ appointmentId: "appointment-demo", reused: true }));
  click("booking-customer-add");
  fill("booking-customer-name", "Demo Neu");
  fill("booking-notes", "Testnotiz");
  const form = screen.getByTestId("booking-form");
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(screen.getByTestId("booking-save")).toHaveProperty("disabled", true);
  expect((await screen.findByRole("alert")).textContent).toMatch(/unveränderten Angaben erneut speichern/);
  expect(screen.getByTestId("booking-notes")).toHaveProperty("value", "Testnotiz");
  expect(screen.getByTestId("booking-customer-name")).toHaveProperty("value", "Demo Neu");
  expect(onBooked).not.toHaveBeenCalled();
  click("booking-save");
  await waitFor(() => expect(onBooked).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledTimes(3);
  expect(post.mock.calls[1]).toEqual(["/api/appointments", expect.objectContaining({
    customerId: "customer-demo", idempotencyKey: expect.any(String),
  })]);
  expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
});

it("SF-023 keeps guests, refreshes availability, and changes the group key only for changed requests", async () => {
  const { post, onBooked, calendar } = openModal();
  post.mockResolvedValueOnce(conflict())
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(conflict())
    .mockResolvedValueOnce(Response.json({ bookingGroupId: "group-demo" }));
  click("group-guest-add");
  click("group-guest-add");
  fill("group-guest-name-0", "Demo Zwei");
  fill("group-guest-name-1", "Demo Drei");
  fill("group-guest-start-0", "09:30");
  fill("group-guest-start-1", "10:00");
  calendar.mockReturnValueOnce(Response.json({
    staff, appointments: [{ staffId: staff[0].id, startMinute: 540, endMinute: 570 }],
  }));
  click("booking-save");
  expect((await screen.findByRole("alert")).textContent).toBe("Die Zeit ist bereits belegt.");
  expect(screen.getByText(/Bitte Verfügbarkeiten prüfen/)).toBeTruthy();
  expect(screen.getByTestId("group-guest-name-1")).toHaveProperty("value", "Demo Drei");
  click("booking-availability");
  await waitFor(() => expect(screen.getByTestId("booking-availability-list").textContent).toContain("belegt"));
  click("booking-save");
  await screen.findByText(/Speicherung nicht bestätigt/);
  click("booking-save");
  await screen.findByText("Die Zeit ist bereits belegt.");
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(post.mock.calls[2]).toEqual(post.mock.calls[0]);
  expect(onBooked).not.toHaveBeenCalled();
  fill("group-guest-start-1", "10:30");
  click("booking-save");
  await waitFor(() => expect(onBooked).toHaveBeenCalledWith("Gruppenbuchung gespeichert.", "2026-11-09"));
  expect(post.mock.calls[0][0]).toBe("/api/appointments/group");
  expect(post.mock.calls[3][1].idempotencyKey).not.toBe(post.mock.calls[0][1].idempotencyKey);
});

it("keeps duplicate date rows distinct and only rekeys the corrected slot after a conflict", async () => {
  const { post, onBooked } = openModal();
  post.mockResolvedValueOnce(Response.json({ customerId: "walk-in-demo" }))
    .mockResolvedValueOnce(Response.json({ appointmentId: "first" }))
    .mockResolvedValueOnce(conflict())
    .mockResolvedValueOnce(Response.json({ appointmentId: "first", reused: true }))
    .mockResolvedValueOnce(Response.json({ appointmentId: "second" }));
  click("booking-add-date");
  fill("booking-extra-date-0", "2026-11-09");
  click("booking-save");
  await screen.findByText("Die Zeit ist bereits belegt.");
  expect(post.mock.calls[1][1].date).toBe(post.mock.calls[2][1].date);
  expect(post.mock.calls[1][1].idempotencyKey).not.toBe(post.mock.calls[2][1].idempotencyKey);
  fill("booking-extra-date-0", "2026-11-10");
  click("booking-save");
  await waitFor(() => expect(onBooked).toHaveBeenCalledOnce());
  expect(post.mock.calls[3]).toEqual(post.mock.calls[1]);
  expect(post.mock.calls[4][1].idempotencyKey).not.toBe(post.mock.calls[2][1].idempotencyKey);
});

it("replays each date with its own key after an incomplete successful response", async () => {
  const { post, onBooked } = openModal();
  post.mockResolvedValueOnce(Response.json({ customerId: "walk-in-demo" }))
    .mockResolvedValueOnce(Response.json({ appointmentId: "first" }))
    .mockResolvedValueOnce(new Response("{", { status: 201 }))
    .mockResolvedValueOnce(Response.json({ appointmentId: "first", reused: true }))
    .mockResolvedValueOnce(Response.json({ appointmentId: "second", reused: true }));
  click("booking-customer-walkin");
  click("booking-add-date");
  click("booking-save");
  await screen.findByText(/Speicherung nicht bestätigt/);
  expect(onBooked).not.toHaveBeenCalled();
  click("booking-save");
  await waitFor(() => expect(onBooked).toHaveBeenCalledOnce());
  expect(post.mock.calls[1][1].idempotencyKey).not.toBe(post.mock.calls[2][1].idempotencyKey);
  expect(post.mock.calls.slice(3)).toEqual(post.mock.calls.slice(1, 3));
});

it("rechecks a new name before repeating an unconfirmed customer creation", async () => {
  const { post, onBooked, search } = openModal();
  post.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ appointmentId: "appointment-demo" }));
  click("booking-customer-add");
  fill("booking-customer-name", "Demo Neu");
  click("booking-save");
  await screen.findByText(/Speicherung nicht bestätigt/);
  search.mockReturnValueOnce(Response.json({
    customers: [{ id: "customer-demo", displayName: "Demo Neu" }],
  }));
  click("booking-save");
  await waitFor(() => expect(onBooked).toHaveBeenCalledOnce());
  expect(post.mock.calls[1]).toEqual(["/api/appointments", expect.objectContaining({
    customerId: "customer-demo",
  })]);
});
