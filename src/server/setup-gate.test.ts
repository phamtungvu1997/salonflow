import { describe, expect, it } from "vitest";

import { assertOwnerPassword, assertSetupOpen, assertSetupToken } from "./setup-gate";

describe("setup gate", () => {
  it("closes as soon as any user exists", () => {
    expect(() => assertSetupOpen(0)).not.toThrow();
    expect(() => assertSetupOpen(1)).toThrow(/deaktiviert/);
  });

  it("requires the bootstrap token only in production", () => {
    expect(() => assertSetupToken({ SALONFLOW_ENV: "development" }, null)).not.toThrow();
    expect(() =>
      assertSetupToken({ SALONFLOW_ENV: "production", SETUP_BOOTSTRAP_TOKEN: "bootstrap-token-16" }, "bootstrap-token-16"),
    ).not.toThrow();
    expect(() =>
      assertSetupToken({ SALONFLOW_ENV: "production", SETUP_BOOTSTRAP_TOKEN: "bootstrap-token-16" }, "wrong-token-value"),
    ).toThrow(/ungültig/);
    expect(() => assertSetupToken({ SALONFLOW_ENV: "production" }, "bootstrap-token-16")).toThrow(/fehlt/);
  });

  it("refuses demo passwords", () => {
    expect(() => assertOwnerPassword("salonflow-dev")).toThrow(/Passwort/);
    expect(() => assertOwnerPassword("ein-langes-passwort")).not.toThrow();
  });
});
