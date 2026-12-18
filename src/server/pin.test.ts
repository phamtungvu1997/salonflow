import { describe, expect, it } from "vitest";

import { isFourDigitPin, PIN_ATTEMPT_LIMIT } from "./pin";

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
});
