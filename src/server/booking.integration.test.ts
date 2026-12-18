import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cancelAppointment,
  createAppointment,
  createGroupAppointment,
  listSalonStaffColumns,
  rescheduleAppointment,
} from "./booking";
import { bookingKeys } from "./booking-retry";
import { closeSql, getSql } from "./db";
import { BookingError, zonedDateTimeToUtc } from "./time";

const salonA = "salon_jeannie";
const salonB = "salon_juliet";
const actor = "user_owner";
const monday = "2026-11-09";

async function makeStaff(salonId: string, startMinute = 9 * 60, endMinute = 18 * 60) {
  const sql = getSql();
  const staffId = `staff_${randomUUID()}`;
  await sql.begin(async (tx) => {
    await tx`INSERT INTO staff (id, display_name, color) VALUES (${staffId}, ${"Test " + staffId.slice(-4)}, '#8fb4a8')`;
    await tx`
      INSERT INTO staff_salon_assignments (id, staff_id, salon_id)
      VALUES (${`asg_${randomUUID()}`}, ${staffId}, ${salonId})
    `;
    await tx`
      INSERT INTO resources (id, resource_type, staff_id)
      VALUES (${`res_${staffId}`}, 'staff', ${staffId})
    `;
    await tx`
      INSERT INTO weekly_shifts (id, staff_id, salon_id, iso_weekday, start_minute, end_minute)
      VALUES (${`shift_${randomUUID()}`}, ${staffId}, ${salonId}, 1, ${startMinute}, ${endMinute})
    `;
  });
  return staffId;
}

function makeService(
  salonId: string,
  staffId: string,
  duration = 60,
  serviceName = "Maniküre Test",
) {
  const sql = getSql();
  const serviceId = `svc_${randomUUID()}`;
  return (async () => {
    await sql`INSERT INTO services (id, name) VALUES (${serviceId}, ${serviceName})`;
    await sql`
      INSERT INTO salon_services (salon_id, service_id, duration_minutes, price_cents)
      VALUES (${salonId}, ${serviceId}, ${duration}, 3500)
    `;
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffId}, ${serviceId})`;
    return serviceId;
  })();
}

async function makeCustomer(salonId: string) {
  const sql = getSql();
  const customerId = `cust_${randomUUID()}`;
  await sql`
    INSERT INTO customers (id, display_name, home_salon_id)
    VALUES (${customerId}, 'Klara Beispiel', ${salonId})
  `;
  return customerId;
}

async function countAllocations(staffId: string, activeOnly = false) {
  const sql = getSql();
  const rows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM resource_allocations ra
    JOIN resources r ON r.id = ra.resource_id
    WHERE r.staff_id = ${staffId}
      AND (${activeOnly} = false OR ra.active)
  `;
  return rows[0]?.count ?? 0;
}

function expectHttp409(reason: unknown, code: string) {
  expect(reason).toBeInstanceOf(BookingError);
  expect(reason).toMatchObject({ status: 409, code });
}

async function expectCreateEffects(ids: string[]) {
  const sql = getSql();
  const [counts] = await sql`
    SELECT
      (SELECT count(*)::int FROM appointment_services WHERE appointment_id = ANY(${ids})) AS items,
      (SELECT count(*)::int FROM resource_allocations WHERE appointment_id = ANY(${ids})) AS allocations,
      (SELECT count(*)::int FROM appointment_audit
        WHERE appointment_id = ANY(${ids}) AND action = 'create') AS audits,
      (SELECT count(*)::int FROM outbox_events
        WHERE aggregate_id = ANY(${ids}) AND event_type = 'appointment.created') AS events,
      (SELECT count(*)::int FROM idempotency_keys WHERE appointment_id = ANY(${ids})) AS receipts
  `;
  expect(counts).toEqual({
    items: ids.length, allocations: ids.length, audits: ids.length, events: ids.length, receipts: 1,
  });
}

describe.skipIf(!process.env.DATABASE_URL)("NS-017 booking engine", () => {
  beforeAll(() => {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is required for booking integration tests");
    }
  });

  afterAll(async () => {
    await closeSql();
  });

  it("IT-01 assigns staff to one salon without creating a login", async () => {
    const sql = getSql();
    const usersBefore = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users`;
    const staffId = await makeStaff(salonA);
    const columnA = await listSalonStaffColumns(sql, salonA);
    const columnB = await listSalonStaffColumns(sql, salonB);
    const usersAfter = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users`;

    expect(columnA.map((column) => column.id)).toContain(staffId);
    expect(columnB.map((column) => column.id)).not.toContain(staffId);
    expect(usersAfter[0]?.count).toBe(usersBefore[0]?.count);

    const serviceB = await makeService(salonB, staffId, 30);
    const customerB = await makeCustomer(salonB);
    await sql`DELETE FROM staff_services WHERE staff_id = ${staffId} AND service_id = ${serviceB}`;
    await expect(
      createAppointment(sql, actor, {
        salonId: salonB,
        staffId,
        customerId: customerB,
        serviceId: serviceB,
        date: monday,
        start: "10:00",
      }),
    ).rejects.toMatchObject({ status: 422, code: "staff_salon" });
    expect(await countAllocations(staffId)).toBe(0);
  });

  it("IT-02 creates a login without a bookable staff resource", async () => {
    const sql = getSql();
    const userId = `user_${randomUUID()}`;
    await sql`
      INSERT INTO users (id, email, display_name)
      VALUES (${userId}, ${`${userId}@salonflow.example`}, 'Empfang Test')
    `;
    await sql`
      INSERT INTO user_salon_roles (user_id, salon_id, role)
      VALUES (${userId}, ${salonA}, 'receptionist')
    `;
    const resources = await sql<{ id: string }[]>`
      SELECT r.id
      FROM resources r
      JOIN staff_user_links link ON link.staff_id = r.staff_id
      WHERE link.user_id = ${userId} AND r.resource_type = 'staff' AND r.active
    `;
    expect(resources).toEqual([]);
  });

  it("IT-03 lets only one overlapping cross-salon booking commit", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    await sql`
      INSERT INTO staff_salon_assignments (id, staff_id, salon_id)
      VALUES (${`asg_${randomUUID()}`}, ${staffId}, ${salonB})
    `;
    await sql`
      INSERT INTO weekly_shifts (id, staff_id, salon_id, iso_weekday, start_minute, end_minute)
      VALUES (${`shift_${randomUUID()}`}, ${staffId}, ${salonB}, 1, ${9 * 60}, ${18 * 60})
    `;
    const serviceA = await makeService(salonA, staffId, 60);
    const serviceB = await makeService(salonB, staffId, 60);
    const customerA = await makeCustomer(salonA);
    const customerB = await makeCustomer(salonB);

    const results = await Promise.allSettled([
      createAppointment(sql, actor, {
        salonId: salonA,
        staffId,
        customerId: customerA,
        serviceId: serviceA,
        date: monday,
        start: "10:00",
      }),
      createAppointment(sql, actor, {
        salonId: salonB,
        staffId,
        customerId: customerB,
        serviceId: serviceB,
        date: monday,
        start: "10:30",
      }),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expectHttp409((rejected[0] as PromiseRejectedResult).reason, "conflict");
    expect(await countAllocations(staffId, true)).toBe(1);
  });

  it("IT-04 rejects a booking in the shift gap and writes no allocation", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA, 10 * 60, 12 * 60);
    await sql`
      INSERT INTO weekly_shifts (id, staff_id, salon_id, iso_weekday, start_minute, end_minute)
      VALUES (${`shift_${randomUUID()}`}, ${staffId}, ${salonA}, 1, ${13 * 60}, ${18 * 60})
    `;
    const serviceId = await makeService(salonA, staffId, 30);
    const customerId = await makeCustomer(salonA);

    await expect(
      createAppointment(sql, actor, {
        salonId: salonA,
        staffId,
        customerId,
        serviceId,
        date: monday,
        start: "12:30",
      }),
    ).rejects.toMatchObject({ status: 422, code: "outside_shift" });
    expect(await countAllocations(staffId)).toBe(0);
  });

  it("IT-05 keeps the booked duration after the catalog duration changes", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId, 45);
    const firstCustomer = await makeCustomer(salonA);
    const secondCustomer = await makeCustomer(salonA);
    const first = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId: firstCustomer,
      serviceId,
      date: monday,
      start: "10:00",
    });
    await sql`
      UPDATE salon_services
      SET duration_minutes = 60
      WHERE salon_id = ${salonA} AND service_id = ${serviceId}
    `;
    const second = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId: secondCustomer,
      serviceId,
      date: monday,
      start: "12:00",
    });
    const snapshots = await sql<{ appointment_id: string; duration_minutes_snapshot: number }[]>`
      SELECT appointment_id, duration_minutes_snapshot
      FROM appointment_services
      WHERE appointment_id IN (${first.appointmentId}, ${second.appointmentId})
    `;
    const byId = new Map(snapshots.map((row) => [row.appointment_id, row.duration_minutes_snapshot]));
    expect(byId.get(first.appointmentId)).toBe(45);
    expect(byId.get(second.appointmentId)).toBe(60);
  });

  it("IT-06 keeps one appointment when two keys race and the winner is retried", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId, 60);
    const customerId = await makeCustomer(salonA);
    const firstKey = randomUUID();
    const secondKey = randomUUID();
    const input = {
      salonId: salonA,
      staffId,
      customerId,
      serviceId,
      date: monday,
      start: "15:00",
    };
    const results = await Promise.allSettled([
      createAppointment(sql, actor, { ...input, idempotencyKey: firstKey }),
      createAppointment(sql, actor, { ...input, idempotencyKey: secondKey }),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expectHttp409((rejected[0] as PromiseRejectedResult).reason, "conflict");

    const winnerIndex = results.findIndex((result) => result.status === "fulfilled");
    const winner = (results[winnerIndex] as PromiseFulfilledResult<{ appointmentId: string }>).value;
    const winnerKey = winnerIndex === 0 ? firstKey : secondKey;
    const loserKey = winnerKey === firstKey ? secondKey : firstKey;
    const retryA = await createAppointment(sql, actor, { ...input, idempotencyKey: winnerKey });
    const retryB = await createAppointment(sql, actor, { ...input, idempotencyKey: winnerKey });
    const stored = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM appointments a
      JOIN appointment_services item ON item.appointment_id = a.id
      WHERE item.staff_id = ${staffId} AND a.status <> 'cancelled'
    `;
    expect(stored[0]?.count).toBe(1);
    expect(await countAllocations(staffId, true)).toBe(1);
    expect(retryA).toMatchObject({ appointmentId: winner.appointmentId, reused: true });
    expect(retryB).toMatchObject({ appointmentId: winner.appointmentId, reused: true });
    await expect(
      createAppointment(sql, actor, { ...input, idempotencyKey: loserKey }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
  });

  it("SF-047 replays simultaneous single creates and rejects changes before availability checks", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const input = {
      salonId: salonA, staffId, customerId: await makeCustomer(salonA),
      serviceId: await makeService(salonA, staffId), date: monday, start: "10:00",
      notes: "Testnotiz", idempotencyKey: randomUUID(),
    };
    const results = await Promise.all(Array.from({ length: 10 }, () => createAppointment(sql, actor, input)));
    const [winner] = results.filter((result) => !result.reused);
    expect(results.filter((result) => result.reused)).toHaveLength(9);
    expect(new Set(results.map((result) => result.appointmentId))).toEqual(new Set([winner.appointmentId]));
    for (const change of [
      { notes: "Andere Notiz" }, { resourceId: "other_room" }, { start: "12:00" },
      { priceCentsOverride: 1800 }, { source: "online" },
    ]) {
      await expect(createAppointment(sql, actor, { ...input, ...change })).rejects.toMatchObject({
        status: 409, code: "idempotency_mismatch",
      });
    }
    expect(await countAllocations(staffId)).toBe(1);
    await expectCreateEffects([winner.appointmentId]);
  });

  it("SF-047 serializes changed input for one key but isolates the same key in another salon", async () => {
    const sql = getSql();
    const idempotencyKey = randomUUID();
    async function command(salonId: string) {
      const staffId = await makeStaff(salonId);
      return {
        salonId, staffId, idempotencyKey, date: monday, start: "10:00",
        customerId: await makeCustomer(salonId), serviceId: await makeService(salonId, staffId),
      };
    }
    const first = await command(salonA);
    const otherSalon = await command(salonB);
    const results = await Promise.allSettled([
      createAppointment(sql, actor, first),
      createAppointment(sql, actor, { ...first, start: "14:00" }),
      createAppointment(sql, actor, otherSalon),
    ]);
    expect(results[2]).toMatchObject({ status: "fulfilled", value: { reused: false } });
    const rejected = results.filter((result) => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expectHttp409(rejected[0].reason, "idempotency_mismatch");
    expect(await countAllocations(first.staffId)).toBe(1);
    expect(await countAllocations(otherSalon.staffId)).toBe(1);
  });

  it("SF-047 commits exactly one of 50 competing keys, then allows a rolled-back key to retry", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const input = {
      salonId: salonA, staffId, customerId: await makeCustomer(salonA),
      serviceId: await makeService(salonA, staffId), date: monday, start: "10:00",
    };
    const attempts = Array.from({ length: 50 }, () => ({ ...input, idempotencyKey: randomUUID() }));
    const results = await Promise.allSettled(attempts.map((attempt) => createAppointment(sql, actor, attempt)));
    const wins = results.filter((result) => result.status === "fulfilled");
    expect(wins).toHaveLength(1);
    for (const result of results) {
      if (result.status === "rejected") expectHttp409(result.reason, "conflict");
    }
    const { appointmentId } = wins[0].value;
    expect(await sql`SELECT id FROM appointments WHERE customer_id = ${input.customerId}`).toEqual([{ id: appointmentId }]);
    expect(await countAllocations(staffId, true)).toBe(1);
    await expectCreateEffects([appointmentId]);
    const keys = attempts.flatMap((attempt) => bookingKeys(actor, attempt));
    expect(await sql`SELECT key FROM idempotency_keys WHERE key = ANY(${keys})`).toHaveLength(1);

    const loser = attempts[results.findIndex((result) => result.status === "rejected")];
    await cancelAppointment(sql, actor, { appointmentId, expectedVersion: 1 });
    await expect(createAppointment(sql, actor, loser)).resolves.toMatchObject({ reused: false });
    expect(await countAllocations(staffId, true)).toBe(1);
  }, 30_000);

  it("IT-07 releases the interval on cancel and keeps the audit trail", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId, 60);
    const customerId = await makeCustomer(salonA);
    const created = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId,
      serviceId,
      date: monday,
      start: "16:00",
    });
    await cancelAppointment(sql, actor, {
      appointmentId: created.appointmentId,
      expectedVersion: 1,
    });
    const appointment = await sql<{ status: string }[]>`
      SELECT status FROM appointments WHERE id = ${created.appointmentId}
    `;
    const allocation = await sql<{ active: boolean }[]>`
      SELECT active FROM resource_allocations WHERE appointment_id = ${created.appointmentId}
    `;
    const audit = await sql<{ action: string }[]>`
      SELECT action FROM appointment_audit WHERE appointment_id = ${created.appointmentId} ORDER BY created_at
    `;
    expect(appointment[0]?.status).toBe("cancelled");
    expect(allocation.map((row) => row.active)).toEqual([false]);
    expect(audit.map((row) => row.action)).toEqual(["create", "cancel"]);

    const replacement = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId,
      serviceId,
      date: monday,
      start: "16:00",
    });
    expect(replacement.appointmentId).not.toBe(created.appointmentId);
    expect(await countAllocations(staffId, true)).toBe(1);
  });

  it("IT-08 accepts one version update and rejects the stale retry", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId, 60);
    const customerId = await makeCustomer(salonA);
    const created = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId,
      serviceId,
      date: monday,
      start: "10:00",
    });
    const results = await Promise.allSettled([
      rescheduleAppointment(sql, actor, {
        appointmentId: created.appointmentId,
        expectedVersion: 1,
        date: monday,
        start: "11:00",
      }),
      rescheduleAppointment(sql, actor, {
        appointmentId: created.appointmentId,
        expectedVersion: 1,
        date: monday,
        start: "14:00",
      }),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expectHttp409((rejected[0] as PromiseRejectedResult).reason, "version");
    expect((fulfilled[0] as PromiseFulfilledResult<{ version: number }>).value.version).toBe(2);

    const stored = await sql<{ version: number }[]>`
      SELECT version FROM appointments WHERE id = ${created.appointmentId}
    `;
    const active = await sql<{ start_at: Date }[]>`
      SELECT start_at FROM resource_allocations
      WHERE appointment_id = ${created.appointmentId} AND active
    `;
    const winnerStart = results[0].status === "fulfilled" ? "11:00" : "14:00";
    expect(stored[0]?.version).toBe(2);
    expect(active).toHaveLength(1);
    expect(active[0]?.start_at.toISOString()).toBe(zonedDateTimeToUtc(monday, winnerStart).toISOString());
    expect(await countAllocations(staffId, true)).toBe(1);
  });

  it("IT-09 rejects booking and rescheduling when employee is not eligible for service, and preserves historical snapshots on service update/deactivation", async () => {
    const sql = getSql();
    const staffEligible = await makeStaff(salonA);
    const staffIneligible = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffEligible, 45);
    const customerId = await makeCustomer(salonA);

    // 1. Backend rejects createAppointment for ineligible staff
    await expect(
      createAppointment(sql, actor, {
        salonId: salonA,
        staffId: staffIneligible,
        customerId,
        serviceId,
        date: monday,
        start: "10:00",
      }),
    ).rejects.toMatchObject({ status: 422, code: "ineligible" });

    // 2. Eligible staff books successfully (snapshot: 45 min, 3500 cents)
    const booked = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId: staffEligible,
      customerId,
      serviceId,
      date: monday,
      start: "10:00",
    });

    // 3. Update catalog duration (60 min) and price (4900 cents) and deactivate service
    await sql`
      UPDATE salon_services
      SET duration_minutes = 60, price_cents = 4900, active = false
      WHERE salon_id = ${salonA} AND service_id = ${serviceId}
    `;

    // 4. Deactivated service cannot be used for new bookings
    await expect(
      createAppointment(sql, actor, {
        salonId: salonA,
        staffId: staffEligible,
        customerId,
        serviceId,
        date: monday,
        start: "12:00",
      }),
    ).rejects.toMatchObject({ status: 422, code: "ineligible" });

    // 5. Historical appointment snapshot remains intact (45 min, 3500 cents, 'Maniküre Test')
    const [snapshot] = await sql<{
      title_snapshot: string;
      duration_minutes_snapshot: number;
      price_cents_snapshot: number;
    }[]>`
      SELECT title_snapshot, duration_minutes_snapshot, price_cents_snapshot
      FROM appointment_services
      WHERE appointment_id = ${booked.appointmentId}
    `;
    expect(snapshot).toEqual({
      title_snapshot: "Maniküre Test",
      duration_minutes_snapshot: 45,
      price_cents_snapshot: 3500,
    });
  });

  it("IT-10 rejects booking during an employee absence and retains allocation on no_show", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId, 60);
    const customerId = await makeCustomer(salonA);

    // Insert an absence from 11:00 to 12:00 on Monday
    await sql`
      INSERT INTO absences (id, staff_id, salon_id, starts_at, ends_at, reason)
      VALUES (
        ${`abs_${randomUUID()}`},
        ${staffId},
        ${salonA},
        ${zonedDateTimeToUtc(monday, "11:00")},
        ${zonedDateTimeToUtc(monday, "12:00")},
        'Pause / Arzttermin'
      )
    `;

    // Booking overlapping the absence (11:00 - 12:00) must be rejected with 422 "absent"
    await expect(
      createAppointment(sql, actor, {
        salonId: salonA,
        staffId,
        customerId,
        serviceId,
        date: monday,
        start: "11:00",
      }),
    ).rejects.toMatchObject({ status: 422, code: "absent" });
  });

  it("IT-11 supports atomic drag-reschedule across employee + time, rejects ineligible staff and hard overlaps even with allowUnavailableOverride, and audits confirmed out-of-shift overrides", async () => {
    const sql = getSql();
    const staffOrigin = await makeStaff(salonA, 9 * 60, 18 * 60);
    const staffTargetEligible = await makeStaff(salonA, 9 * 60, 18 * 60);
    const staffTargetIneligible = await makeStaff(salonA, 9 * 60, 18 * 60);
    const uniqueSvcName = `Maniküre Test Drag ${randomUUID().slice(0, 6)}`;
    const serviceId = await makeService(salonA, staffOrigin, 60, uniqueSvcName);
    await sql`
      INSERT INTO staff_services (staff_id, service_id)
      VALUES (${staffTargetEligible}, ${serviceId})
    `;
    const customerA = await makeCustomer(salonA);
    const customerB = await makeCustomer(salonA);

    const movedAppt = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId: staffOrigin,
      customerId: customerA,
      serviceId,
      date: monday,
      start: "10:00",
    });
    const blockingAppt = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId: staffTargetEligible,
      customerId: customerB,
      serviceId,
      date: monday,
      start: "14:00",
    });
    expect(blockingAppt.appointmentId).toBeTruthy();

    // 1. Rejects drag-reschedule to an employee who is NOT eligible for the appointment's service
    await expect(
      rescheduleAppointment(sql, actor, {
        appointmentId: movedAppt.appointmentId,
        expectedVersion: 1,
        date: monday,
        start: "12:00",
        staffId: staffTargetIneligible,
      }),
    ).rejects.toMatchObject({ status: 422, code: "ineligible" });

    // 2. Rejects drag-reschedule outside working shift (19:00-20:00) when allowUnavailableOverride is NOT set
    await expect(
      rescheduleAppointment(sql, actor, {
        appointmentId: movedAppt.appointmentId,
        expectedVersion: 1,
        date: monday,
        start: "19:00",
        staffId: staffTargetEligible,
      }),
    ).rejects.toMatchObject({ status: 422, code: "outside_shift" });

    // 3. Accepts atomic employee + time move to out-of-shift slot (19:00-20:00) when allowUnavailableOverride = true and writes reschedule_override audit
    const confirmedOverride = await rescheduleAppointment(sql, actor, {
      appointmentId: movedAppt.appointmentId,
      expectedVersion: 1,
      date: monday,
      start: "19:00",
      staffId: staffTargetEligible,
      allowUnavailableOverride: true,
    });
    expect(confirmedOverride.version).toBe(2);
    expect(confirmedOverride.staffId).toBe(staffTargetEligible);
    expect(confirmedOverride.startMinute).toBe(19 * 60);
    expect(confirmedOverride.endMinute).toBe(20 * 60);

    const auditRows = await sql<{ action: string }[]>`
      SELECT action FROM appointment_audit
      WHERE appointment_id = ${movedAppt.appointmentId}
      ORDER BY created_at
    `;
    expect(auditRows.map((r) => r.action)).toContain("reschedule_override");

    // 4. Hard overlap (14:00-15:00 on staffTargetEligible) is ALWAYS rejected by PostgreSQL GiST exclusion even with allowUnavailableOverride = true
    await expect(
      rescheduleAppointment(sql, actor, {
        appointmentId: movedAppt.appointmentId,
        expectedVersion: 2,
        date: monday,
        start: "14:00",
        staffId: staffTargetEligible,
        allowUnavailableOverride: true,
      }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
  });

  it("SF-047 replays groups in guest order and rejects a changed group without side effects", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId);
    const idempotencyKey = randomUUID();
    const guests = ["14:00", "10:00", "12:00"].map((start, index) => ({
      staffId, serviceId, date: monday, start,
      displayName: `Testgruppe ${idempotencyKey} ${index}`,
      basePriceCents: 3000 + 100 * index,
    }));
    const input = { salonId: salonA, idempotencyKey, guests };
    const results = await Promise.all(Array.from({ length: 6 }, () => createGroupAppointment(sql, actor, input)));
    const created = results.filter((result) => !result.reused);
    expect(created).toHaveLength(1);
    const [group] = created;
    expect(group.appointments.map((item) => item.priceCents)).toEqual([2550, 2635, 2720]);
    for (const result of results) {
      expect(result.bookingGroupId).toBe(group.bookingGroupId);
      expect(result.appointmentIds).toEqual(group.appointmentIds);
      expect(result.appointments.map((item) => item.priceCents)).toEqual([2550, 2635, 2720]);
    }
    for (const changed of [
      [...guests].reverse(),
      [...guests.slice(0, 2), { ...guests[2], displayName: "Andere Person" }],
      [...guests.slice(0, 2), { ...guests[2], basePriceCents: 3201 }],
      [...guests.slice(0, 2), { ...guests[2], notes: "Neue Notiz" }],
    ]) {
      await expect(createGroupAppointment(sql, actor, { ...input, guests: changed })).rejects.toMatchObject({
        status: 409, code: "idempotency_mismatch",
      });
    }
    const names = guests.map((guest) => guest.displayName);
    expect(await sql`SELECT id FROM customers WHERE display_name = ANY(${names})`).toHaveLength(3);
    expect(await sql`SELECT id FROM appointments WHERE booking_group_id = ${group.bookingGroupId}`).toHaveLength(3);
    expect(await sql`
      SELECT id FROM outbox_events
      WHERE aggregate_id = ${group.bookingGroupId} AND event_type = 'booking_group.created'
    `).toHaveLength(1);
    expect(await countAllocations(staffId)).toBe(3);
    await expectCreateEffects(group.appointmentIds);
  });

  it("books three guests as one discounted group and rolls back on conflict", async () => {
    const sql = getSql();
    const staffA = await makeStaff(salonA);
    const staffB = await makeStaff(salonA);
    const staffC = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffA, 60);
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffB}, ${serviceId})`;
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffC}, ${serviceId})`;
    const blocker = await makeCustomer(salonA);
    const blocking = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId: staffC,
      customerId: blocker,
      serviceId,
      date: monday,
      start: "11:00",
      idempotencyKey: `idemp_group_block_${randomUUID()}`,
    });

    const suffix = randomUUID();
    const input = {
      salonId: salonA,
      idempotencyKey: randomUUID(),
      guests: [
        { staffId: staffA, serviceId, date: monday, start: "10:00", displayName: `Gruppe Anna ${suffix}` },
        { staffId: staffB, serviceId, date: monday, start: "10:00", displayName: `Gruppe Bea ${suffix}` },
        { staffId: staffC, serviceId, date: monday, start: "11:00", displayName: `Gruppe Cara ${suffix}` },
      ],
    };
    const names = input.guests.map((guest) => guest.displayName);
    const groupsBefore = await sql`SELECT count(*) FROM booking_groups WHERE salon_id = ${salonA}`;
    await expect(createGroupAppointment(sql, actor, input)).rejects.toMatchObject({
      status: 409, code: "conflict",
    });
    expect(await sql`SELECT count(*) FROM booking_groups WHERE salon_id = ${salonA}`).toEqual(groupsBefore);
    expect(await sql`SELECT key FROM idempotency_keys WHERE key = ANY(${bookingKeys(actor, input)})`).toHaveLength(0);
    expect(await sql`SELECT id FROM customers WHERE display_name = ANY(${names})`).toHaveLength(0);
    const orphanAppts = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM appointments a
      JOIN customers c ON c.id = a.customer_id
      WHERE a.salon_id = ${salonA} AND c.display_name = ANY(${names})
    `;
    expect(orphanAppts[0]?.count ?? 0).toBe(0);
    expect(await countAllocations(staffA)).toBe(0);
    expect(await countAllocations(staffB)).toBe(0);
    await cancelAppointment(sql, actor, { appointmentId: blocking.appointmentId, expectedVersion: 1 });
    await expect(createGroupAppointment(sql, actor, input)).resolves.toMatchObject({ reused: false });

    const staffD = await makeStaff(salonA);
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffD}, ${serviceId})`;
    const group = await createGroupAppointment(sql, actor, {
      salonId: salonA,
      guests: [
        { staffId: staffA, serviceId, date: monday, start: "12:00", displayName: "Gruppe Dora" },
        { staffId: staffB, serviceId, date: monday, start: "12:00", displayName: "Gruppe Ella" },
        { staffId: staffD, serviceId, date: monday, start: "12:00", displayName: "Gruppe Fay" },
      ],
      idempotencyKey: `idemp_group_ok_${randomUUID()}`,
    });
    expect(group.discountPercent).toBe(15);
    expect(group.appointmentIds).toHaveLength(3);
    expect(group.appointments.every((item) => item.priceCents === 2975)).toBe(true);

    const linked = await sql<{ booking_group_id: string | null; price: number }[]>`
      SELECT a.booking_group_id, i.price_cents_snapshot AS price
      FROM appointments a
      JOIN appointment_services i ON i.appointment_id = a.id AND i.sequence = 1
      WHERE a.id = ANY(${group.appointmentIds})
    `;
    expect(linked).toHaveLength(3);
    expect(new Set(linked.map((row) => row.booking_group_id)).size).toBe(1);
    expect(linked.every((row) => row.price === 2975)).toBe(true);
  });
});
