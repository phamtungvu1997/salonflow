import { describe, expect, it } from "vitest";

import {
  applyGroupDiscount,
  GROUP_DISCOUNT_MIN_GUESTS,
  GROUP_DISCOUNT_PERCENT,
} from "./booking";

describe("applyGroupDiscount", () => {
  it("leaves the price alone below the guest threshold", () => {
    expect(applyGroupDiscount(3500, 1)).toBe(3500);
    expect(applyGroupDiscount(3500, 2)).toBe(3500);
    expect(GROUP_DISCOUNT_MIN_GUESTS).toBe(3);
  });

  it("applies fifteen percent for three or more guests", () => {
    expect(applyGroupDiscount(3500, 3)).toBe(2975);
    expect(applyGroupDiscount(10000, 4)).toBe(8500);
    expect(GROUP_DISCOUNT_PERCENT).toBe(15);
  });

  it("rounds half cents to the nearest euro cent", () => {
    expect(applyGroupDiscount(3333, 3)).toBe(2833);
  });
});
