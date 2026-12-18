import { z } from "zod";

import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { completeAppointment } from "@/server/booking";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { readLoyaltySnapshot } from "@/server/loyalty";
import { BookingError } from "@/server/time";

const bodySchema = z.object({ expectedVersion: z.number().int() });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "invalid", "Abschlussdaten unvollständig.");
    const sql = getSql();
    const rows = await sql<{ salon_id: string; customer_id: string | null }[]>`
      SELECT salon_id, customer_id FROM appointments WHERE id = ${id}
    `;
    if (!rows[0]) throw new BookingError(404, "missing", "Termin nicht gefunden.");
    assertSalon(user, rows[0].salon_id);
    if (!canManageSalon(user, rows[0].salon_id)) {
      throw new BookingError(403, "forbidden", "Diese Rolle darf Termine nicht abschließen.");
    }
    const result = await completeAppointment(sql, user.id, {
      appointmentId: id,
      expectedVersion: parsed.data.expectedVersion,
    });
    const loyalty = rows[0].customer_id
      ? await readLoyaltySnapshot(sql, rows[0].salon_id, rows[0].customer_id)
      : null;
    return Response.json({ ...result, loyalty });
  } catch (error) {
    return apiError(error);
  }
}
