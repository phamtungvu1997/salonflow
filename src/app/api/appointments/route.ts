import { z } from "zod";

import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { createAppointment } from "@/server/booking";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

const createSchema = z.object({
  salonId: z.string().min(1),
  staffId: z.string().min(1),
  customerId: z.string().min(1),
  serviceId: z.string().min(1),
  date: z.string(),
  start: z.string(),
  notes: z.string().trim().max(2000).optional(),
  idempotencyKey: z.string().min(8).max(80).optional(),
  resourceId: z.string().min(1).optional(),
  technicianPreference: z.enum(["requested", "any"]).optional(),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "invalid", "Buchungsdaten unvollständig.");
    assertSalon(user, parsed.data.salonId);
    if (!canManageSalon(user, parsed.data.salonId)) {
      throw new BookingError(403, "forbidden", "Diese Rolle darf keine Termine anlegen.");
    }
    const result = await createAppointment(getSql(), user.id, parsed.data);
    return Response.json(result, { status: result.reused ? 200 : 201 });
  } catch (error) {
    return apiError(error);
  }
}
