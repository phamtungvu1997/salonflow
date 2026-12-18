import { z } from "zod";

import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { createAppointment } from "@/server/booking";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { parseTreatwellNotice } from "@/server/treatwell/parse";
import { BookingError } from "@/server/time";

const bodySchema = z.object({
  salonId: z.string().min(1),
  text: z.string().min(1),
  secret: z.string().optional(),
});

function authorized(request: Request, secret: string | undefined) {
  const expected = process.env.TREATWELL_WEBHOOK_SECRET;
  if (!expected) {
    const preview = process.env.VERCEL_ENV === "preview" || process.env.VERCEL_ENV === "development";
    const production =
      !preview &&
      (process.env.NODE_ENV === "production" ||
        process.env.SALONFLOW_ENV === "production" ||
        process.env.VERCEL_ENV === "production");
    return !production;
  }
  const header = request.headers.get("x-treatwell-secret");
  return header === expected || secret === expected;
}

export async function POST(request: Request) {
  try {
    const user = await requireUser().catch(() => null);
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "invalid", "Treatwell-Nachricht ist unvollständig.");
    const body = parsed.data;
    if (!user && !authorized(request, body.secret)) {
      throw new BookingError(401, "auth", "Treatwell-Zugang fehlt.");
    }
    if (user) {
      assertSalon(user, body.salonId);
      if (!canManageSalon(user, body.salonId)) {
        throw new BookingError(403, "forbidden", "Keine Berechtigung für Treatwell.");
      }
    }
    const notice = parseTreatwellNotice(body.text);
    if (!notice.externalRef || !notice.date || !notice.start || !notice.serviceName) {
      throw new BookingError(422, "invalid", "Treatwell-Nachricht ist unvollständig.");
    }
    const sql = getSql();
    const actors = await sql<{ user_id: string }[]>`
      SELECT user_id FROM user_salon_roles
      WHERE salon_id = ${body.salonId}
      ORDER BY CASE role WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END
      LIMIT 1
    `;
    const actorUserId = user?.id ?? actors[0]?.user_id;
    if (!actorUserId) throw new BookingError(422, "actor", "Kein Benutzer für den Salon.");
    if (notice.kind === "cancel") {
      const rows = await sql<{ id: string; version: number }[]>`
        SELECT id, version FROM appointments
        WHERE source = 'treatwell' AND external_ref = ${notice.externalRef}
        LIMIT 1
      `;
      if (!rows[0]) return Response.json({ ok: true, ignored: true });
      const { cancelAppointment } = await import("@/server/booking");
      await cancelAppointment(sql, actorUserId, {
        appointmentId: rows[0].id,
        expectedVersion: rows[0].version,
      });
      return Response.json({ ok: true, cancelled: true });
    }
    const services = await sql<{ id: string }[]>`
      SELECT s.id FROM services s
      JOIN salon_services ss ON ss.service_id = s.id AND ss.salon_id = ${body.salonId} AND ss.active
      WHERE lower(s.name) = lower(${notice.serviceName})
      LIMIT 1
    `;
    const staff = await sql<{ id: string }[]>`
      SELECT s.id FROM staff s
      JOIN staff_salon_assignments a ON a.staff_id = s.id AND a.salon_id = ${body.salonId} AND a.active
      WHERE lower(s.display_name) = lower(${notice.staffName ?? ""})
      LIMIT 1
    `;
    if (!services[0] || !staff[0]) {
      const conflictId = `cnf_${crypto.randomUUID()}`;
      await sql`
        INSERT INTO booking_conflicts (id, salon_id, source, external_ref, status, payload)
        VALUES (
          ${conflictId}, ${body.salonId}, 'treatwell', ${notice.externalRef}, 'OPEN',
          ${JSON.stringify({ reason: "unmapped", notice })}
        )
        ON CONFLICT (source, external_ref) WHERE status = 'OPEN' AND external_ref IS NOT NULL
        DO NOTHING
      `;
      return Response.json({ ok: true, queued: true, conflictId }, { status: 202 });
    }
    const customers = notice.customerName
      ? await sql<{ id: string }[]>`
          SELECT id FROM customers
          WHERE home_salon_id = ${body.salonId} AND lower(display_name) = lower(${notice.customerName})
          LIMIT 1
        `
      : [];
    const result = await createAppointment(sql, actorUserId, {
      salonId: body.salonId,
      staffId: staff[0].id,
      customerId: customers[0]?.id,
      walkInName: customers[0] ? undefined : notice.customerName ?? "Treatwell Gast",
      serviceId: services[0].id,
      date: notice.date,
      start: notice.start,
      source: "treatwell",
      externalRef: notice.externalRef,
      queueOnConflict: true,
    });
    return Response.json(result, { status: "queued" in result && result.queued ? 202 : 201 });
  } catch (error) {
    return apiError(error);
  }
}
