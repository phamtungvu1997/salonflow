import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { GROUP_BONUS_NOTE, NO_SHOW_CALL_MESSAGE, STUDIO_ESTIMATE_LABEL } from "@/shared/mobile-contracts";

import { toGermanE164 } from "./phone";
import { cutoffBlocks, cutoffMessage, dayPart, priceQuote } from "./policy";

describe("mobile booking policy", () => {
  it("normalizes German numbers to E.164", () => {
    expect(toGermanE164("0170 1112233")).toBe("+491701112233");
    expect(toGermanE164("+49 170 1112233")).toBe("+491701112233");
    expect(toGermanE164("00491701112233")).toBe("+491701112233");
  });

  it("blocks changes inside the 24 hour window", () => {
    const now = new Date("2026-12-18T08:00:00.000Z");
    expect(cutoffBlocks(new Date(now.getTime() + 60 * 60_000), now, 24)).toBe(true);
    expect(cutoffBlocks(new Date(now.getTime() + 48 * 3_600_000), now, 24)).toBe(false);
    expect(cutoffMessage(24)).toContain("24 Stunden");
    expect(cutoffMessage(24)).toContain("Studio");
  });

  it("keeps the studio estimate on every price", () => {
    expect(priceQuote(4500)).toEqual({
      priceCents: 4500,
      priceLabel: "45,00 €",
      estimateLabel: STUDIO_ESTIMATE_LABEL,
    });
    expect(STUDIO_ESTIMATE_LABEL).toBe("Geschätzter Preis · Zahlung vor Ort im Studio");
    expect(GROUP_BONUS_NOTE).toContain("Einzelbesuch");
    expect(NO_SHOW_CALL_MESSAGE).toContain("rufen Sie den Salon");
  });

  it("splits the day into Vormittag, Nachmittag and Abend", () => {
    expect(dayPart(9 * 60)).toBe("Vormittag");
    expect(dayPart(13 * 60)).toBe("Nachmittag");
    expect(dayPart(18 * 60)).toBe("Abend");
  });

  it("shows the estimate sentence on the mobile price bar", () => {
    const ui = readFileSync("apps/mobile/src/ui/primitives.tsx", "utf8");
    expect(ui).toContain(STUDIO_ESTIMATE_LABEL);
  });
});
