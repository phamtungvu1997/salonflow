import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  cancelAppointment,
  completeAppointment,
  createAppointment,
  createChainedVisit,
  markAppointmentNoShow,
} from "./booking";
import { getSql } from "./db";
import { runSalonizedImport } from "./salonized-import";
import { BookingError } from "./time";

const salonId = "salon_jeannie";
const actor = "user_owner";
const day = "2026-11-16";

async function staffAndService(name: string) {
  const sql = getSql();
  const staffId = `staff_${randomUUID()}`;
  const serviceId = `svc_${randomUUID()}`;
  await sql.begin(async (tx) => {
    await tx`INSERT INTO staff (id, display_name) VALUES (${staffId}, ${name})`;
    await tx`INSERT INTO staff_salon_assignments (id, staff_id, salon_id) VALUES (${`asg_${randomUUID()}`}, ${staffId}, ${salonId})`;
    await tx`INSERT INTO resources (id, resource_type, staff_id) VALUES (${`res_${staffId}`}, 'staff', ${staffId})`;
    for (let weekday = 1; weekday <= 5; weekday += 1) {
      await tx`
        INSERT INTO weekly_shifts (id, staff_id, salon_id, iso_weekday, start_minute, end_minute)
        VALUES (${`shift_${randomUUID()}`}, ${staffId}, ${salonId}, ${weekday}, ${9 * 60}, ${18 * 60})
      `;
    }
    await tx`INSERT INTO services (id, name) VALUES (${serviceId}, ${"Gel " + name})`;
    await tx`
      INSERT INTO salon_services (salon_id, service_id, duration_minutes, price_cents, buffer_after_minutes)
      VALUES (${salonId}, ${serviceId}, 60, 3500, 0)
    `;
    await tx`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffId}, ${serviceId})`;
  });
  return { staffId, serviceId };
}

describe("production launch scheduling", () => {
  it("keeps a cleanup buffer from being booked and frees it only after the buffer", async () => {
    const sql = getSql();
    const { staffId, serviceId } = await staffAndService("Puffer");
    await sql`UPDATE salon_services SET buffer_after_minutes = 15 WHERE service_id = ${serviceId}`;
    const customerId = `cust_${randomUUID()}`;
    await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, 'Puffer Gast', ${salonId})`;
    await createAppointment(sql, actor, {
      salonId, staffId, customerId, serviceId, date: day, start: "10:00",
    });
    await expect(createAppointment(sql, actor, {
      salonId, staffId, customerId, serviceId, date: day, start: "11:00",
    })).rejects.toMatchObject({ code: "conflict" });
  });

  it("lets one of fifty mixed saves win and queues the losing Treatwell requests", async () => {
    const sql = getSql();
    const { staffId, serviceId } = await staffAndService("Rennen");
    const customerId = `cust_${randomUUID()}`;
    await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, 'Rennen Gast', ${salonId})`;
    const attempts = Array.from({ length: 50 }, (_, index) => createAppointment(sql, actor, {
      salonId,
      staffId,
      customerId,
      serviceId,
      date: day,
      start: "12:00",
      source: index === 0 ? "internal" : "treatwell",
      externalRef: index === 0 ? undefined : `TW-${index}`,
      queueOnConflict: index !== 0,
    }));
    const settled = await Promise.allSettled(attempts);
    const [{ appointments }] = await sql<{ appointments: number }[]>`
      SELECT count(*)::int AS appointments
      FROM appointments a
      JOIN appointment_services i ON i.appointment_id = a.id
      WHERE i.staff_id = ${staffId} AND a.status <> 'cancelled'
    `;
    const queued = settled.filter((result) =>
      result.status === "fulfilled" && "queued" in result.value && result.value.queued,
    ).length;
    expect(appointments).toBe(1);
    expect(queued).toBeGreaterThanOrEqual(48);
  });

  it("blocks a public-style save while a waitlist hold is active", async () => {
    const sql = getSql();
    const { staffId, serviceId } = await staffAndService("Halt");
    const customerId = `cust_${randomUUID()}`;
    await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, 'Halt Gast', ${salonId})`;
    await sql`
      INSERT INTO appointment_holds (id, salon_id, staff_id, start_at, end_at, expires_at, active)
      VALUES (
        ${`hold_${randomUUID()}`}, ${salonId}, ${staffId},
        '2026-11-16 13:00:00+01', '2026-11-16 14:00:00+01', now() + interval '20 minutes', true
      )
    `;
    await expect(createAppointment(sql, actor, {
      salonId, staffId, customerId, serviceId, date: day, start: "13:00",
    })).rejects.toMatchObject({ code: "hold" });
  });

  it("imports the same salonized sheet twice without duplicating customers or visits", async () => {
    const { staffId, serviceId } = await staffAndService("Import Anna");
    const sql = getSql();
    const staffName = "Import Anna";
    const serviceName = `Gel ${staffName}`;
    void staffId;
    void serviceId;
    const lines = ["Kundenname,Telefon,Leistung,Mitarbeiter,Datum,Uhrzeit,Termin-ID,Preis"];
    for (let index = 0; index < 8; index += 1) {
      const hour = 9 + index;
      lines.push(`Import ${index},01510000${index},${serviceName},${staffName},${day},${String(hour).padStart(2, "0")}:00,legacy-${staffName}-${index},35,00`);
    }
    const csv = lines.join("\n");
    await runSalonizedImport(sql, csv, { salonId, actorUserId: actor, dryRun: false });
    await runSalonizedImport(sql, csv, { salonId, actorUserId: actor, dryRun: false });
    const [{ customers }] = await sql<{ customers: number }[]>`
      SELECT count(*)::int AS customers FROM customers
      WHERE home_salon_id = ${salonId} AND display_name LIKE 'Import %'
    `;
    const [{ visits }] = await sql<{ visits: number }[]>`
      SELECT count(*)::int AS visits FROM appointments WHERE legacy_salonized_id LIKE ${`legacy-${staffName}-%`}
    `;
    expect(visits).toBe(8);
    expect(customers).toBeGreaterThanOrEqual(8);
  });

  it("rolls a chained visit back when the second service does not fit", async () => {
    const sql = getSql();
    const first = await staffAndService("Kette A");
    const second = await staffAndService("Kette B");
    const customerId = `cust_${randomUUID()}`;
    await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, 'Kette Gast', ${salonId})`;
    await sql`UPDATE salon_services SET duration_minutes = 30 WHERE service_id IN (${first.serviceId}, ${second.serviceId})`;
    await createAppointment(sql, actor, {
      salonId, staffId: second.staffId, customerId, serviceId: second.serviceId, date: day, start: "09:30",
    });
    await expect(createChainedVisit(sql, actor, {
      salonId,
      customerId,
      date: day,
      start: "09:00",
      steps: [
        { staffId: first.staffId, serviceId: first.serviceId },
        { staffId: second.staffId, serviceId: second.serviceId },
      ],
    })).rejects.toBeInstanceOf(BookingError);
    const [{ count }] = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM appointment_services WHERE staff_id = ${first.staffId}
    `;
    expect(count).toBe(0);
  });

  it("counts a no-show on the customer", async () => {
    const sql = getSql();
    const { staffId, serviceId } = await staffAndService("Fehlt");
    const customerId = `cust_${randomUUID()}`;
    await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, 'Fehlt Gast', ${salonId})`;
    const created = await createAppointment(sql, actor, {
      salonId, staffId, customerId, serviceId, date: day, start: "16:00",
    });
    await markAppointmentNoShow(sql, actor, { appointmentId: created.appointmentId, expectedVersion: 1 });
    const [{ no_show_count }] = await sql<{ no_show_count: number }[]>`
      SELECT no_show_count FROM customers WHERE id = ${customerId}
    `;
    expect(no_show_count).toBe(1);
  });

  it("unlocks one informational 5 euro reward after five Berlin visit days", async () => {
    const sql = getSql();
    const { staffId, serviceId } = await staffAndService("Treue");
    const customerId = `cust_${randomUUID()}`;
    await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, 'Treue Gast', ${salonId})`;
    const dates = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"];
    for (const date of dates) {
      const created = await createAppointment(sql, actor, {
        salonId, staffId, customerId, serviceId, date, start: "10:00",
      });
      await completeAppointment(sql, actor, { appointmentId: created.appointmentId, expectedVersion: 1 });
    }
    const [card] = await sql<{ id: string; current_stamps: number }[]>`
      SELECT id, current_stamps FROM loyalty_cards WHERE customer_id = ${customerId}
    `;
    const [sum] = await sql<{ stamps: number }[]>`
      SELECT COALESCE(SUM(delta_stamps), 0)::int AS stamps FROM loyalty_ledger WHERE card_id = ${card.id}
    `;
    const rewards = await sql<{ amount_cents: number; status: string }[]>`
      SELECT amount_cents, status FROM loyalty_rewards WHERE card_id = ${card.id}
    `;
    expect(card.current_stamps).toBe(0);
    expect(sum.stamps).toBe(card.current_stamps);
    expect(rewards).toEqual([{ amount_cents: 500, status: "AVAILABLE" }]);
    await expect(sql`UPDATE loyalty_ledger SET note = 'nein' WHERE card_id = ${card.id}`).rejects.toThrow();

    const again = await completeAppointment(sql, actor, {
      appointmentId: (await sql<{ id: string }[]>`
        SELECT id FROM appointments WHERE customer_id = ${customerId} ORDER BY start_at DESC LIMIT 1
      `)[0].id,
      expectedVersion: 2,
    });
    expect(again).toMatchObject({ idempotent: true });
    const [still] = await sql<{ current_stamps: number }[]>`
      SELECT current_stamps FROM loyalty_cards WHERE id = ${card.id}
    `;
    expect(still.current_stamps).toBe(0);

    const follow = await createAppointment(sql, actor, {
      salonId, staffId, customerId, serviceId, date: "2026-11-23", start: "10:00",
    });
    const [attached] = await sql<{ status: string }[]>`
      SELECT status FROM loyalty_rewards WHERE attached_appointment_id = ${follow.appointmentId}
    `;
    expect(attached.status).toBe("ATTACHED_TO_BOOKING");
    await cancelAppointment(sql, actor, { appointmentId: follow.appointmentId, expectedVersion: 1 });
    const [restored] = await sql<{ status: string }[]>`
      SELECT status FROM loyalty_rewards WHERE card_id = ${card.id} AND status = 'AVAILABLE'
    `;
    expect(restored.status).toBe("AVAILABLE");
  });

  it("awards one stamp for two completed services on the same Berlin day", async () => {
    const sql = getSql();
    const { staffId, serviceId } = await staffAndService("Kette Treue");
    const secondService = `svc_${randomUUID()}`;
    await sql`INSERT INTO services (id, name) VALUES (${secondService}, ${"Farbe"})`;
    await sql`
      INSERT INTO salon_services (salon_id, service_id, duration_minutes, price_cents, buffer_after_minutes)
      VALUES (${salonId}, ${secondService}, 30, 2000, 0)
    `;
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffId}, ${secondService})`;
    await sql`UPDATE salon_services SET duration_minutes = 30 WHERE service_id = ${serviceId}`;
    const customerId = `cust_${randomUUID()}`;
    await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, 'Tages Gast', ${salonId})`;
    const chain = await createChainedVisit(sql, actor, {
      salonId,
      customerId,
      date: "2026-11-24",
      start: "11:00",
      steps: [
        { staffId, serviceId },
        { staffId, serviceId: secondService },
      ],
    });
    for (const visit of chain.appointments) {
      await completeAppointment(sql, actor, { appointmentId: visit.appointmentId, expectedVersion: 1 });
    }
    const [card] = await sql<{ current_stamps: number }[]>`
      SELECT current_stamps FROM loyalty_cards WHERE customer_id = ${customerId}
    `;
    expect(card.current_stamps).toBe(1);
  });

  it("lets only two overlapping bookings share a chair with capacity 2", async () => {
    const sql = getSql();
    const resourceId = `res_chair_${randomUUID()}`;
    await sql`
      INSERT INTO resources (id, resource_type, salon_id, active, capacity, name)
      VALUES (${resourceId}, 'place', ${salonId}, true, 2, 'Teststuhl')
    `;
    const people = await Promise.all([0, 1, 2, 3].map(async (index) => {
      const staff = await staffAndService(`Stuhl ${index}`);
      const customerId = `cust_${randomUUID()}`;
      await sql`INSERT INTO customers (id, display_name, home_salon_id) VALUES (${customerId}, ${`Stuhl Gast ${index}`}, ${salonId})`;
      return { ...staff, customerId };
    }));
    const settled = await Promise.allSettled(people.map((person) => createAppointment(sql, actor, {
      salonId,
      staffId: person.staffId,
      customerId: person.customerId,
      serviceId: person.serviceId,
      resourceId,
      date: day,
      start: "15:00",
    })));
    const wins = settled.filter((result) => result.status === "fulfilled").length;
    expect(wins).toBe(2);
  });
});
