import { importSalonized } from "@/lib/import/salonized/engine.mjs";
import { createAppointment } from "./booking";
import type { Db } from "./db";
import { applyImportedVisitCount } from "./loyalty";

type ImportOptions = { salonId: string; dryRun?: boolean; actorUserId: string };

export async function runSalonizedImport(sql: Db, csvText: string, options: ImportOptions) {
  const prepared = await importSalonized(sql, csvText, {
    salonId: options.salonId,
    writeCustomers: !options.dryRun,
  });
  if (options.dryRun || !prepared.written) return { ...prepared, booked: 0, historicalApplied: 0, rewardsMinted: 0 };
  const customerIds = prepared.customerIds as Record<string, string>;
  const staffByName = prepared.staffByName as Record<string, string>;
  const serviceByName = prepared.serviceByName as Record<string, string>;
  let booked = 0;
  for (const appointment of prepared.appointments ?? []) {
    const customerId = customerIds[appointment.customerLegacyId];
    const staffId = staffByName[appointment.staff.toLowerCase()];
    const serviceId = serviceByName[appointment.service.toLowerCase()];
    if (!customerId || !staffId || !serviceId) continue;
    await createAppointment(sql, options.actorUserId, {
      salonId: options.salonId,
      customerId,
      staffId,
      serviceId,
      date: appointment.date,
      start: appointment.start,
      notes: appointment.notes || undefined,
      source: "salonized",
      legacySalonizedId: appointment.legacyId,
      ...(appointment.priceCents != null ? { priceCentsOverride: appointment.priceCents } : {}),
    });
    booked += 1;
  }
  let historicalApplied = 0;
  const counts = (prepared.historicalVisits ?? {}) as Record<string, number>;
  for (const [legacyId, visitCount] of Object.entries(counts)) {
    const customerId = customerIds[legacyId];
    if (!customerId || visitCount < 1) continue;
    await applyImportedVisitCount(sql, options.actorUserId, {
      salonId: options.salonId,
      customerId,
      visitCount,
    });
    historicalApplied += 1;
  }
  return { ...prepared, booked, historicalApplied, rewardsMinted: 0 };
}
