import { z } from "zod";

import { assertSalon, requireUser } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { runSalonizedImport } from "@/server/salonized-import";
import { BookingError } from "@/server/time";

const bodySchema = z.object({
  salonId: z.string().min(1),
  csv: z.string().min(1).max(1_500_000),
  dryRun: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "import", "Die CSV fehlt oder ist zu groß.");
    assertSalon(user, parsed.data.salonId);
    if (user.rolesBySalon[parsed.data.salonId] !== "owner") {
      throw new BookingError(403, "forbidden", "Nur die Inhaberin kann Salonized importieren.");
    }
    const result = await runSalonizedImport(getSql(), parsed.data.csv, {
      salonId: parsed.data.salonId,
      actorUserId: user.id,
      dryRun: parsed.data.dryRun !== false,
    });
    const appointments = Array.isArray(result.appointments) ? result.appointments.length : Number(result.appointments ?? 0);
    const customers = Array.isArray(result.customers) ? result.customers.length : Number(result.customers ?? 0);
    return Response.json({
      dryRun: parsed.data.dryRun !== false,
      customers,
      appointments,
      errors: result.errors ?? [],
      unmappedStaff: result.unmappedStaff ?? [],
      unmappedServices: result.unmappedServices ?? [],
      booked: result.booked ?? 0,
      historicalApplied: result.historicalApplied ?? 0,
      rewardsMinted: 0,
    });
  } catch (error) {
    return apiError(error);
  }
}
