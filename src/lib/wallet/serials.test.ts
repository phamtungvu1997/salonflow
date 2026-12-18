import { describe, expect, it } from "vitest";

import { serialsUpdatedSince } from "./serials";

describe("wallet serial list", () => {
  const rows = [
    { serialNumber: "lcard_a", version: 2 },
    { serialNumber: "lcard_b", version: 5 },
  ];

  it("returns 204 when nothing changed since the tag", () => {
    expect(serialsUpdatedSince(rows, "5")).toEqual({ status: 204 });
  });

  it("lists only passes newer than the tag", () => {
    expect(serialsUpdatedSince(rows, "2")).toEqual({
      status: 200,
      lastUpdated: "5",
      serialNumbers: ["lcard_b"],
    });
  });

  it("lists every registered pass when the device has no tag", () => {
    const result = serialsUpdatedSince(rows, null);
    expect(result.status).toBe(200);
    expect(result.serialNumbers).toEqual(["lcard_a", "lcard_b"]);
  });
});
