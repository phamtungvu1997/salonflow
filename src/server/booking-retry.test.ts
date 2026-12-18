import { describe, expect, it } from "vitest";

import { bookingFingerprint, bookingKeys } from "./booking-retry";

const single = {
  salonId: "salon_a",
  staffId: "staff_a",
  customerId: "customer_a",
  serviceId: "service_a",
  date: "2026-11-09",
  start: "10:00",
  notes: "Testnotiz",
  idempotencyKey: "example-key",
};
const group = {
  salonId: single.salonId,
  idempotencyKey: single.idempotencyKey,
  guests: ["10:00", "11:00", "12:00"].map((start, index) => ({
    staffId: single.staffId,
    serviceId: single.serviceId,
    date: single.date,
    start,
    displayName: `Testgast ${index}`,
  })),
};

describe("SF-047 booking retry identity", () => {
  it("normalizes defaults, trimmed text and property order without delimiter collisions", () => {
    expect(bookingFingerprint({ source: "internal", ...single, notes: " Testnotiz " }))
      .toBe(bookingFingerprint(single));
    expect(bookingFingerprint({ ...single, staffId: "a|b", customerId: "c" }))
      .not.toBe(bookingFingerprint({ ...single, staffId: "a", customerId: "b|c" }));
    expect(bookingFingerprint(single)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("covers optional prices, resources, notes, source and membership", () => {
    for (const change of [
      { priceCentsOverride: 0 }, { resourceId: "room" }, { notes: undefined },
      { source: "online" }, { bookingGroupId: "other" },
    ]) {
      expect(bookingFingerprint({ ...single, ...change })).not.toBe(bookingFingerprint(single));
    }
  });

  it("binds retries to the complete ordered group before customer lookup or discounting", () => {
    const original = bookingFingerprint(group);
    expect(bookingFingerprint({ ...group, guests: [...group.guests].reverse() })).not.toBe(original);
    for (const change of [
      { displayName: "Testgast B" }, { customerId: "customer_b" }, { notes: "Hinweis" },
      { resourceId: "room" }, { basePriceCents: 0 }, { idempotencyKey: "guest-key" },
    ]) {
      const guests = [...group.guests.slice(0, 2), { ...group.guests[2], ...change }];
      expect(bookingFingerprint({ ...group, guests })).not.toBe(original);
    }
  });

  it("scopes the global primary key to salon, actor and endpoint", () => {
    const keys = [
      ...bookingKeys("actor", single),
      ...bookingKeys("actor", group),
      ...bookingKeys("actor", { ...single, salonId: "salon_b" }),
      ...bookingKeys("another", single),
    ];
    expect(new Set(keys).size).toBe(4);
    expect(bookingKeys("actor", { ...single, idempotencyKey: undefined })).toEqual([]);
  });

  it("locks guest keys in consistent order and rejects aliasing two guests to one key", () => {
    const guests = group.guests.map((guest, index) => ({ ...guest, idempotencyKey: `guest-key-${index}` }));
    expect(bookingKeys("actor", { ...group, guests }))
      .toEqual(bookingKeys("actor", { ...group, guests: [...guests].reverse() }));
    expect(() => bookingKeys("actor", { ...group, guests: [...guests, guests[0]] }))
      .toThrow(expect.objectContaining({ status: 409, code: "idempotency_mismatch" }));
  });
});
