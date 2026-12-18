import { z } from "zod";

import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { migratePaperStamps } from "@/server/loyalty";
import { BookingError } from "@/server/time";

const bodySchema = z.object({
  salonId: z.string().min(1),
  customerId: z.string().min(1),
  stampCount: z.number().int().min(1).max(4),
  reason: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "invalid", "Papierstempel sind 1 bis 4.");
    const { salonId, customerId, stampCount, reason } = parsed.data;
    assertSalon(user, salonId);
    if (!canManageSalon(user, salonId)) {
      throw new BookingError(403, "forbidden", "Diese Rolle darf keine Stempel übertragen.");
    }
    const sql = getSql();
    const customers = await sql<{ id: string }[]>`
      SELECT id FROM customers WHERE id = ${customerId} AND home_salon_id = ${salonId}
    `;
    if (!customers[0]) throw new BookingError(404, "missing", "Kundin nicht gefunden.");
    const loyalty = await migratePaperStamps(sql, user.id, {
      salonId,
      customerId,
      stampCount,
      ownerOverride: user.rolesBySalon[salonId] === "owner",
      reason,
    });
    return Response.json({ loyalty });
  } catch (error) {
    return apiError(error);
  }
}
