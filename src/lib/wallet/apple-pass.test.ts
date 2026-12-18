import { describe, expect, it } from "vitest";

import { WALLET_SANDBOX_STATUS } from "@/shared/mobile-contracts";

import { buildLoyaltyPkpass, stripRendererReport } from "./apple-pass";

const model = {
  serialNumber: "lcard_test",
  authenticationToken: "a".repeat(32),
  publicToken: "public-token",
  salonName: "Jeannie Nagelstudio",
  customerName: "Nora Beispiel",
  currentStamps: 0,
  stampsRequired: 5,
  rewardAvailable: true,
  rewardAmountCents: 500,
  webServiceURL: "http://127.0.0.1:3000/api/wallet/apple",
  passTypeIdentifier: "pass.de.jeannie.salonflow",
  teamIdentifier: "SANDBOX",
};

describe("sandbox pkpass", () => {
  it("contains the 5,00 € bonus when a reward is available", async () => {
    const pass = await buildLoyaltyPkpass(model, process.env);
    expect(pass.sandbox).toBe(true);
    expect(pass.status).toBe(WALLET_SANDBOX_STATUS);
    expect(pass.bytes.includes(Buffer.from("5,00 € Treue-Bonus"))).toBe(true);
    expect(pass.bytes.includes(Buffer.from("SANDBOX-PKPASS-SIGNATURE"))).toBe(true);
    expect(pass.bytes.includes(Buffer.from("strip@2x.png"))).toBe(true);
    expect(pass.bytes.includes(Buffer.from("strip@3x.png"))).toBe(true);
    const report = stripRendererReport();
    expect(["resvg", "png-fallback"]).toContain(report.renderer);
    if (report.renderer === "png-fallback") expect(report.error.length).toBeGreaterThan(0);
    if (report.renderer === "resvg") expect(report.error).toBe("");
  });
});
