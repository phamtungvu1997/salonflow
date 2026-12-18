import { z } from "zod";

import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { rebookWeeksAhead } from "@/server/booking";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

const bodySchema = z.object({ weeks: z.union([z.literal(2), z.literal(3), z.literal(4)]) });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "invalid", "Nur +2, +3 oder +4 Wochen.");
    const sql = getSql();
    const rows = await sql<{ salon_id: string }[]>`
      SELECT salon_id FROM appointments WHERE id = ${id}
    `;
    if (!rows[0]) throw new BookingError(404, "missing", "Termin nicht gefunden.");
    assertSalon(user, rows[0].salon_id);
    if (!canManageSalon(user, rows[0].salon_id)) {
      throw new BookingError(403, "forbidden", "Diese Rolle darf keine Termine anlegen.");
    }
    const result = await rebookWeeksAhead(sql, user.id, { appointmentId: id, weeks: parsed.data.weeks });
    return Response.json(result, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
