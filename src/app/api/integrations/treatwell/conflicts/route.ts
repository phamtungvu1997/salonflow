import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const salonId = new URL(request.url).searchParams.get("salonId");
    if (!salonId) throw new BookingError(422, "invalid", "Salon fehlt.");
    assertSalon(user, salonId);
    const rows = await getSql()<{ id: string; payload: string; external_ref: string | null }[]>`
      SELECT id, payload, external_ref FROM booking_conflicts
      WHERE salon_id = ${salonId} AND status = 'OPEN'
      ORDER BY created_at ASC
    `;
    return Response.json({
      conflicts: rows.map((row) => ({
        id: row.id,
        externalRef: row.external_ref,
        payload: JSON.parse(row.payload) as unknown,
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const body = await request.json() as { salonId?: string; conflictId?: string; resolution?: string };
    if (!body.salonId || !body.conflictId) throw new BookingError(422, "invalid", "Konflikt unvollständig.");
    assertSalon(user, body.salonId);
    if (!canManageSalon(user, body.salonId)) {
      throw new BookingError(403, "forbidden", "Keine Berechtigung.");
    }
    await getSql()`
      UPDATE booking_conflicts
      SET status = ${body.resolution ?? "CONTACTED"}, resolved_at = now()
      WHERE id = ${body.conflictId} AND salon_id = ${body.salonId} AND status = 'OPEN'
    `;
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
