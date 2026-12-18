import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";

import { historicalVisitCounts, reconcileSalonized, normalizePhone } from "@/lib/import/salonized/engine.mjs";
import { hasMicroGap } from "./gap-filler";
import { isProductionRuntime } from "./production";
import { parseIcs, parseTreatwellNotice } from "./treatwell/parse";
import { utilizationLabel } from "@/features/calendar/calendar-schedule";

it("normalizes German mobile numbers to E.164", () => {
  expect(normalizePhone("0151 23450101")).toBe("+4915123450101");
  expect(normalizePhone("+49 151 23450101")).toBe("+4915123450101");
});

it("reconciles a 200-customer salonized sheet without writing", () => {
  const lines = ["Kundenname,Telefon,E-Mail,Leistung,Mitarbeiter,Datum,Uhrzeit,Termin-ID"];
  for (let index = 0; index < 200; index += 1) {
    lines.push(`Gast ${index},01510000${String(index).padStart(4, "0")},g${index}@example.test,Gel,Anna,2026-11-09,09:00,appt-${index}`);
  }
  const report = reconcileSalonized(lines.join("\n"));
  expect(report.errors).toEqual([]);
  expect(report.customers).toHaveLength(200);
  expect(report.appointments).toHaveLength(200);
  const again = reconcileSalonized(lines.join("\n"));
  expect(again.appointments.map((row) => row.legacyId)).toEqual(report.appointments.map((row) => row.legacyId));
});

it("rejects a public slot that leaves a 15 minute hole", () => {
  expect(hasMicroGap(540, 720, [{ start: 555, end: 615 }], 30)).toBe(true);
  expect(hasMicroGap(540, 720, [{ start: 540, end: 600 }], 30)).toBe(false);
});

it("parses a German Treatwell confirmation", () => {
  const notice = parseTreatwellNotice(`
    Buchungsnummer: TW-100
    Kundin: Lena Beispiel
    Telefon: 015112345678
    Behandlung: Shellac
    Mitarbeiterin: Anna Vogel
    Datum: 18.12.2026
    Uhrzeit: 14:30
    Dauer: 60 Minuten
  `);
  expect(notice).toMatchObject({
    kind: "book",
    externalRef: "TW-100",
    date: "2026-12-18",
    start: "14:30",
    serviceName: "Shellac",
  });
  expect(parseIcs("BEGIN:VEVENT\nUID:abc\nDTSTART:20261218T143000\nSUMMARY:Shellac\nEND:VEVENT").uid).toBe("abc");
});

it("counts historical salonized visits without minting a reward", () => {
  expect(
    historicalVisitCounts(
      [
        { date: "2020-01-02", customerLegacyId: "c1" },
        { date: "2020-01-03", customerLegacyId: "c1" },
        { date: "2099-01-01", customerLegacyId: "c1" },
      ],
      "2026-12-18",
    ),
  ).toEqual({ c1: 2 });
});

it("refuses the synthetic seed when the process is production", () => {
  const result = spawnSync(process.execPath, ["scripts/seed.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, SALONFLOW_ENV: "production", NODE_ENV: "production" },
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
});

it("keeps preview logins available and blocks production synthetic mode", () => {
  expect(isProductionRuntime({ VERCEL_ENV: "preview", NODE_ENV: "production" })).toBe(false);
  expect(isProductionRuntime({ SALONFLOW_ENV: "production", NODE_ENV: "production" })).toBe(true);
});

describe("utilization", () => {
  it("states booked share and free time", () => {
    expect(utilizationLabel(600, 468)).toBe("78% ausgelastet · 2h 12m frei");
  });
});
