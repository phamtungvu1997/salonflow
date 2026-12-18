import { describe, expect, it } from "vitest";

import {
  estimatedPriceLabel,
  rewardAttachedLabel,
  rewardReadyLabel,
  stampProgressLabel,
} from "./loyalty-format";
import { canonicalLoyaltySource } from "@/server/loyalty";

describe("loyalty labels", () => {
  it("formats stamp progress and the informational 5 euro bonus", () => {
    expect(stampProgressLabel(3, 5)).toBe("●●●○○ 3/5 Stempel");
    expect(rewardReadyLabel(500)).toBe("🎁 5,00 € Treue-Bonus bereit!");
    expect(rewardAttachedLabel(500)).toBe("🎁 -5,00 € Treue-Bonus (an der Kasse abziehen)");
    expect(estimatedPriceLabel(4500, 500)).toBe("45,00 € → 40,00 €");
  });

  it("maps booking sources onto the loyalty vocabulary", () => {
    expect(canonicalLoyaltySource("internal")).toBe("reception");
    expect(canonicalLoyaltySource("public")).toBe("online");
    expect(canonicalLoyaltySource("online")).toBe("online");
    expect(canonicalLoyaltySource("walk-in")).toBe("walk-in");
    expect(canonicalLoyaltySource("treatwell")).toBe("treatwell");
    expect(canonicalLoyaltySource("salonized")).toBe("salonized");
  });
});
