import { assertSalon, requireUser } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { readLoyaltySnapshot } from "@/server/loyalty";
import { BookingError } from "@/server/time";

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const url = new URL(request.url);
    const salonId = url.searchParams.get("salonId");
    const customerId = url.searchParams.get("customerId");
    if (!salonId || !customerId) throw new BookingError(422, "invalid", "Salon und Kundin fehlen.");
    assertSalon(user, salonId);
    const sql = getSql();
    const customers = await sql<{ id: string }[]>`
      SELECT id FROM customers WHERE id = ${customerId} AND home_salon_id = ${salonId}
    `;
    if (!customers[0]) throw new BookingError(404, "missing", "Kundin nicht gefunden.");
    return Response.json({ loyalty: await readLoyaltySnapshot(sql, salonId, customerId) });
  } catch (error) {
    return apiError(error);
  }
}
