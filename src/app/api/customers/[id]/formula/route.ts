import { z } from "zod";

import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

const patchSchema = z.object({
  salonId: z.string().min(1),
  formulaColor: z.string().trim().max(80).nullable().optional(),
  formulaNotes: z.string().trim().max(500).nullable().optional(),
});

async function ownedCustomer(salonId: string, customerId: string) {
  const sql = getSql();
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM customers WHERE id = ${customerId} AND home_salon_id = ${salonId}
  `;
  if (!rows[0]) throw new BookingError(404, "missing", "Kundin nicht gefunden.");
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const salonId = new URL(request.url).searchParams.get("salonId") ?? "";
    assertSalon(user, salonId);
    await ownedCustomer(salonId, id);
    const sql = getSql();
    const rows = await sql<{ formula_color: string | null; formula_notes: string | null }[]>`
      SELECT formula_color, formula_notes FROM customers WHERE id = ${id} AND home_salon_id = ${salonId}
    `;
    return Response.json({
      formulaColor: rows[0]?.formula_color ?? null,
      formulaNotes: rows[0]?.formula_notes ?? null,
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const parsed = patchSchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "formula", "Die Formel ist zu lang.");
    assertSalon(user, parsed.data.salonId);
    if (!canManageSalon(user, parsed.data.salonId)) {
      throw new BookingError(403, "forbidden", "Die Formel darf hier nicht geändert werden.");
    }
    await ownedCustomer(parsed.data.salonId, id);
    const sql = getSql();
    await sql`
      UPDATE customers
      SET formula_color = ${parsed.data.formulaColor || null},
          formula_notes = ${parsed.data.formulaNotes || null}
      WHERE id = ${id} AND home_salon_id = ${parsed.data.salonId}
    `;
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
