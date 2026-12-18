import { assertSalon, requireUser } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const salonId = new URL(request.url).searchParams.get("salonId") ?? "";
    assertSalon(user, salonId);
    const sql = getSql();
    const rows = await sql<{
      service_id: string | null;
      staff_id: string;
      notes: string | null;
      formula_color: string | null;
      formula_notes: string | null;
    }[]>`
      SELECT ss.service_id, i.staff_id, a.notes, c.formula_color, c.formula_notes
      FROM appointments a
      JOIN appointment_services i ON i.appointment_id = a.id AND i.sequence = 1
      JOIN customers c ON c.id = a.customer_id AND c.home_salon_id = ${salonId}
      LEFT JOIN services s ON lower(s.name) = lower(i.title_snapshot) AND s.active
      LEFT JOIN salon_services ss
        ON ss.service_id = s.id AND ss.salon_id = a.salon_id AND ss.active
      WHERE a.customer_id = ${id}
        AND a.salon_id = ${salonId}
        AND a.status <> 'cancelled'
      ORDER BY a.start_at DESC
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) return Response.json({ visit: null });
    const formula = [row.formula_color, row.formula_notes].filter(Boolean).join(" · ");
    const notes = [row.notes?.trim(), formula ? `Formel: ${formula}` : ""].filter(Boolean).join("\n");
    return Response.json({
      visit: {
        serviceId: row.service_id,
        staffId: row.staff_id,
        notes: notes || null,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
