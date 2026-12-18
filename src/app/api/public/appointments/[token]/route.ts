import { cancelAppointment } from "@/server/booking";
import { buildAppointmentIcs } from "@/server/appointment-ics";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

async function loadManaged(token: string) {
  const sql = getSql();
  const rows = await sql<{
    id: string;
    version: number;
    status: string;
    start_at: Date;
    end_at: Date;
    salon_id: string;
    salon_name: string;
    cancel_cutoff_hours: number;
    title: string;
  }[]>`
    SELECT a.id, a.version, a.status, a.start_at, a.end_at, a.salon_id,
           s.name AS salon_name, s.cancel_cutoff_hours, i.title_snapshot AS title
    FROM appointments a
    JOIN salons s ON s.id = a.salon_id
    JOIN appointment_services i ON i.appointment_id = a.id AND i.sequence = 1
    WHERE a.public_manage_token = ${token}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const row = await loadManaged(token);
    if (!row || row.status === "cancelled") {
      throw new BookingError(404, "missing", "Termin nicht gefunden.");
    }
    const body = buildAppointmentIcs({
      uid: row.id,
      start: row.start_at,
      end: row.end_at,
      summary: row.title,
      location: row.salon_name,
    });
    return new Response(body, {
      headers: {
        "content-type": "text/calendar; charset=utf-8",
        "content-disposition": "attachment; filename=termin.ics",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const row = await loadManaged(token);
    if (!row || row.status === "cancelled") {
      throw new BookingError(404, "missing", "Termin nicht gefunden.");
    }
    const cutoffMs = Math.max(0, row.cancel_cutoff_hours ?? 24) * 60 * 60 * 1000;
    if (row.start_at.getTime() - Date.now() < cutoffMs) {
      throw new BookingError(422, "cutoff", "Die Stornofrist ist abgelaufen.");
    }
    const sql = getSql();
    const owners = await sql<{ user_id: string }[]>`
      SELECT user_id FROM user_salon_roles
      WHERE salon_id = ${row.salon_id} AND role = 'owner'
      LIMIT 1
    `;
    const actor = owners[0]?.user_id;
    if (!actor) throw new BookingError(403, "forbidden", "Stornierung ist gerade nicht möglich.");
    await cancelAppointment(sql, actor, { appointmentId: row.id, expectedVersion: row.version });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
