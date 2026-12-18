import { describe, expect, it } from "vitest";

import { isFourDigitPin, PIN_ATTEMPT_LIMIT, pinIsLocked } from "./pin";

describe("iPad PIN", () => {
  it("accepts exactly four digits", () => {
    expect(isFourDigitPin("0421")).toBe(true);
    expect(isFourDigitPin("123")).toBe(false);
    expect(isFourDigitPin("12345")).toBe(false);
    expect(isFourDigitPin("12a4")).toBe(false);
  });

  it("locks after five failures", () => {
    expect(PIN_ATTEMPT_LIMIT).toBe(5);
  });

  it("releases the lock after pin_locked_until", () => {
    const now = Date.parse("2026-12-18T10:00:00.000Z");
    expect(pinIsLocked(5, "2026-12-18T11:00:00.000Z", now)).toBe(true);
    expect(pinIsLocked(5, "2026-12-18T09:00:00.000Z", now)).toBe(false);
    expect(pinIsLocked(4, "2026-12-18T11:00:00.000Z", now)).toBe(false);
    expect(pinIsLocked(5, null, now)).toBe(true);
  });
});
