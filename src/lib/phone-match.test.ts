import { describe, expect, it } from "vitest";

import { phoneLast4, whatsAppLink } from "./phone-match";

describe("phone match", () => {
  it("keeps the last four digits", () => {
    expect(phoneLast4("+49 176 12340001")).toBe("0001");
    expect(phoneLast4("12")).toBeNull();
  });

  it("builds a wa.me link without sending a message", () => {
    expect(whatsAppLink("0176 12340001")).toBe("https://wa.me/4917612340001");
    expect(whatsAppLink("")).toBeNull();
  });
});
