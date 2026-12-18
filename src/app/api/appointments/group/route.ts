import { z } from "zod";

import { assertSalon, requireUser } from "@/server/auth";
import { createGroupAppointment } from "@/server/booking";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

const guestSchema = z.object({
  staffId: z.string().min(1),
  serviceId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  customerId: z.string().min(1).optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
  notes: z.string().trim().max(2000).optional(),
  resourceId: z.string().min(1).optional(),
  basePriceCents: z.number().int().min(0).optional(),
  idempotencyKey: z.string().min(8).max(80).optional(),
});

const bodySchema = z.object({
  salonId: z.string().min(1),
  guests: z.array(guestSchema).min(3).max(12),
  idempotencyKey: z.string().min(8).max(80).optional(),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new BookingError(
        422,
        "invalid",
        "Eine Gruppe braucht mindestens drei Personen mit Leistung, Mitarbeiterin und Uhrzeit.",
      );
    }
    for (const guest of parsed.data.guests) {
      if (!guest.customerId && !guest.displayName) {
        throw new BookingError(422, "customer_fields", "Bitte den Namen der Kundin angeben.");
      }
    }
    assertSalon(user, parsed.data.salonId);
    const result = await createGroupAppointment(getSql(), user.id, {
      salonId: parsed.data.salonId,
      guests: parsed.data.guests,
      idempotencyKey: parsed.data.idempotencyKey,
      source: "internal",
    });
    return Response.json(result, { status: result.reused ? 200 : 201 });
  } catch (error) {
    return apiError(error);
  }
}
