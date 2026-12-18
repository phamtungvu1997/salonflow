import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { reconcileSalonized } from "@/lib/import/salonized/engine.mjs";
import { parseTreatwellNotice } from "@/server/treatwell/parse";

function fixture(name: string) {
  return readFileSync(path.join(process.cwd(), "tests", "fixtures", name), "utf8");
}

describe("import fixtures", () => {
  it("parses the fictional Salonized CSV without minting a reward", () => {
    const report = reconcileSalonized(fixture("salonized/appointments.csv"));
    expect(report.errors).toEqual([]);
    expect(report.customers).toHaveLength(1);
    expect(report.customers[0].name).toBe("Mara Nordlicht");
    expect(report.appointments).toHaveLength(2);
    expect(report.rewardsMinted).toBe(0);
    expect((report.historicalVisits as Record<string, number>).kd_nordlicht).toBe(1);
  });

  it("keeps a repeated Treatwell reference visible instead of dropping it", () => {
    const booked = parseTreatwellNotice(fixture("treatwell/book.txt"));
    const cancelled = parseTreatwellNotice(fixture("treatwell/cancel.txt"));
    const collision = parseTreatwellNotice(fixture("treatwell/collision.txt"));
    expect(booked.kind).toBe("book");
    expect(booked.externalRef).toBe("TW-44021");
    expect(booked.date).toBe("2027-01-20");
    expect(cancelled.kind).toBe("cancel");
    expect(cancelled.externalRef).toBe(booked.externalRef);
    expect(collision.kind).toBe("book");
    expect(collision.externalRef).toBe(booked.externalRef);
    expect(collision.date).not.toBe(booked.date);
  });
});
