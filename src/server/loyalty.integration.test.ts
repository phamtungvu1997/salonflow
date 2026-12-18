import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cancelAppointment,
  completeAppointment,
  createAppointment,
  createChainedVisit,
  createGroupAppointment,
  markAppointmentNoShow,
} from "./booking";
import { closeSql, getSql } from "./db";
import { readLoyaltySnapshot } from "./loyalty";

const salonA = "salon_jeannie";
const salonB = "salon_juliet";
const actor = "user_owner";

async function makeStaff(salonId: string) {
  const sql = getSql();
  const staffId = `staff_${randomUUID()}`;
  await sql.begin(async (tx) => {
    await tx`INSERT INTO staff (id, display_name, color) VALUES (${staffId}, ${"Test " + staffId.slice(-4)}, '#8fb4a8')`;
    await tx`
      INSERT INTO staff_salon_assignments (id, staff_id, salon_id)
      VALUES (${`asg_${randomUUID()}`}, ${staffId}, ${salonId})
    `;
    await tx`
      INSERT INTO resources (id, resource_type, staff_id, capacity)
      VALUES (${`res_${staffId}`}, 'staff', ${staffId}, 1)
    `;
    for (let weekday = 1; weekday <= 7; weekday += 1) {
      await tx`
        INSERT INTO weekly_shifts (id, staff_id, salon_id, iso_weekday, start_minute, end_minute)
        VALUES (${`shift_${randomUUID()}`}, ${staffId}, ${salonId}, ${weekday}, ${8 * 60}, ${20 * 60})
      `;
    }
  });
  return staffId;
}

async function makeService(salonId: string, staffId: string, name = "Maniküre Test") {
  const sql = getSql();
  const serviceId = `svc_${randomUUID()}`;
  await sql`INSERT INTO services (id, name) VALUES (${serviceId}, ${name})`;
  await sql`
    INSERT INTO salon_services (salon_id, service_id, duration_minutes, price_cents)
    VALUES (${salonId}, ${serviceId}, 30, 4500)
  `;
  await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffId}, ${serviceId})`;
  return serviceId;
}

async function makeCustomer(salonId: string) {
  const sql = getSql();
  const customerId = `cust_${randomUUID()}`;
  await sql`
    INSERT INTO customers (id, display_name, home_salon_id)
    VALUES (${customerId}, 'Nora Treue', ${salonId})
  `;
  return customerId;
}

async function bookAndComplete(input: {
  staffId: string;
  customerId: string;
  serviceId: string;
  date: string;
  start?: string;
  source?: string;
}) {
  const sql = getSql();
  const created = await createAppointment(sql, actor, {
    salonId: salonA,
    staffId: input.staffId,
    customerId: input.customerId,
    serviceId: input.serviceId,
    date: input.date,
    start: input.start ?? "10:00",
    source: input.source,
  });
  const done = await completeAppointment(sql, actor, {
    appointmentId: created.appointmentId,
    expectedVersion: 1,
  });
  return { ...created, ...done };
}

describe.skipIf(!process.env.DATABASE_URL)("visit loyalty and chair capacity", () => {
  beforeAll(() => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  });

  afterAll(async () => {
    await closeSql();
  });

  it("unlocks one 5,00 € reward on visit 5, redeems it on visit 6, and ignores a duplicate complete", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId);
    const customerId = await makeCustomer(salonA);
    const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"];
    for (const date of dates) {
      await bookAndComplete({ staffId, customerId, serviceId, date });
    }
    const unlocked = await readLoyaltySnapshot(sql, salonA, customerId);
    expect(unlocked.currentStamps).toBe(0);
    expect(unlocked.rewardAvailable).toBe(true);
    expect(unlocked.rewardAmountCents).toBe(500);

    const sixth = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId,
      serviceId,
      date: "2026-12-08",
      start: "10:00",
    });
    const attached = await sql<{ status: string; amount_cents: number }[]>`
      SELECT status, amount_cents FROM loyalty_rewards
      WHERE salon_id = ${salonA} AND customer_id = ${customerId}
      ORDER BY created_at
    `;
    expect(attached).toEqual([{ status: "ATTACHED_TO_BOOKING", amount_cents: 500 }]);

    const redeemed = await completeAppointment(sql, actor, {
      appointmentId: sixth.appointmentId,
      expectedVersion: 1,
    });
    await completeAppointment(sql, actor, {
      appointmentId: sixth.appointmentId,
      expectedVersion: redeemed.version,
    });
    const rewards = await sql<{ status: string }[]>`
      SELECT status FROM loyalty_rewards WHERE customer_id = ${customerId} AND salon_id = ${salonA}
    `;
    const stamps = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM loyalty_ledger
      WHERE customer_id = ${customerId} AND salon_id = ${salonA}
        AND event_type = 'STAMP_EARNED' AND open_day_key IS NOT NULL
    `;
    expect(rewards.map((row) => row.status)).toEqual(["REDEEMED"]);
    expect(stamps[0]?.count).toBe(5);
    const notices = await sql<{ status: string }[]>`
      SELECT status FROM notification_outbox
      WHERE template_key = 'loyalty_reward_unlocked' AND payload LIKE ${"%" + customerId + "%"}
    `;
    expect(notices[0]?.status).toBe("simulated");
  });

  it("awards one stamp for a same-day service chain", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const first = await makeService(salonA, staffId, "Maniküre Kette");
    const second = await makeService(salonA, staffId, "Pflege Kette");
    const customerId = await makeCustomer(salonA);
    const chain = await createChainedVisit(sql, actor, {
      salonId: salonA,
      customerId,
      date: "2026-12-09",
      start: "11:00",
      steps: [
        { staffId, serviceId: first },
        { staffId, serviceId: second },
      ],
    });
    for (const step of chain.appointments) {
      await completeAppointment(sql, actor, { appointmentId: step.appointmentId, expectedVersion: 1 });
    }
    const snap = await readLoyaltySnapshot(sql, salonA, customerId);
    expect(snap.currentStamps).toBe(1);
    const stamps = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM loyalty_ledger
      WHERE customer_id = ${customerId} AND event_type = 'STAMP_EARNED' AND berlin_visit_date = '2026-12-09'
    `;
    expect(stamps[0]?.count).toBe(1);
  });

  it("restores an attached reward on cancel and voids it when the unlocking visit is reverted", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId);
    const customerId = await makeCustomer(salonA);
    const dates = ["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"];
    let unlockingId = "";
    let unlockingVersion = 1;
    for (const date of dates) {
      const done = await bookAndComplete({ staffId, customerId, serviceId, date, start: "12:00" });
      unlockingId = done.appointmentId;
      unlockingVersion = done.version;
    }
    const rewardVisit = await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId,
      serviceId,
      date: "2026-12-17",
      start: "12:00",
    });
    await cancelAppointment(sql, actor, { appointmentId: rewardVisit.appointmentId, expectedVersion: 1 });
    const afterCancel = await sql<{ status: string }[]>`
      SELECT status FROM loyalty_rewards WHERE customer_id = ${customerId} AND salon_id = ${salonA}
    `;
    expect(afterCancel.map((row) => row.status)).toEqual(["AVAILABLE"]);

    await markAppointmentNoShow(sql, actor, {
      appointmentId: unlockingId,
      expectedVersion: unlockingVersion,
    });
    const afterRevert = await sql<{ status: string }[]>`
      SELECT status FROM loyalty_rewards WHERE customer_id = ${customerId} AND salon_id = ${salonA}
    `;
    expect(afterRevert.map((row) => row.status)).toEqual(["VOIDED"]);
  });

  it("does not consume the reward on a 3-guest group booking", async () => {
    const sql = getSql();
    const staff = [await makeStaff(salonA), await makeStaff(salonA), await makeStaff(salonA)];
    const serviceId = await makeService(salonA, staff[0]);
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staff[1]}, ${serviceId})`;
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staff[2]}, ${serviceId})`;
    const customerId = await makeCustomer(salonA);
    for (const date of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"]) {
      await bookAndComplete({ staffId: staff[0], customerId, serviceId, date, start: "16:00" });
    }
    await createGroupAppointment(sql, actor, {
      salonId: salonA,
      guests: staff.map((staffId, index) => ({
        staffId,
        serviceId,
        date: "2026-12-18",
        start: "16:00",
        customerId: index === 0 ? customerId : undefined,
        displayName: index === 0 ? undefined : `Gast ${index}`,
      })),
    });
    const rewards = await sql<{ status: string }[]>`
      SELECT status FROM loyalty_rewards WHERE customer_id = ${customerId} AND salon_id = ${salonA}
    `;
    expect(rewards.map((row) => row.status)).toEqual(["AVAILABLE"]);
    const other = await readLoyaltySnapshot(sql, salonB, customerId);
    expect(other.currentStamps).toBe(0);
    expect(other.rewardAvailable).toBe(false);
  });

  it("lets exactly two of four overlapping bookings take a capacity-2 chair", async () => {
    const sql = getSql();
    const staff = await Promise.all([makeStaff(salonA), makeStaff(salonA), makeStaff(salonA), makeStaff(salonA)]);
    const serviceId = await makeService(salonA, staff[0], "Stuhltest");
    for (const staffId of staff.slice(1)) {
      await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffId}, ${serviceId})`;
    }
    const resourceType = `chair_${randomUUID().slice(0, 8)}`;
    await sql`
      INSERT INTO resources (id, resource_type, salon_id, active, capacity, name)
      VALUES (${`res_${resourceType}`}, ${resourceType}, ${salonA}, true, 2, 'Teststuhl')
    `;
    await sql`
      UPDATE salon_services SET required_resource_type = ${resourceType}
      WHERE salon_id = ${salonA} AND service_id = ${serviceId}
    `;
    const customers = await Promise.all(staff.map(() => makeCustomer(salonA)));
    const results = await Promise.allSettled(
      staff.map((staffId, index) =>
        createAppointment(sql, actor, {
          salonId: salonA,
          staffId,
          customerId: customers[index],
          serviceId,
          date: "2026-12-21",
          start: "15:00",
        }),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(2);
  });

  it("does not mint a reward from a Salonized visit", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId);
    const customerId = await makeCustomer(salonA);
    await bookAndComplete({
      staffId,
      customerId,
      serviceId,
      date: "2026-12-22",
      source: "salonized",
    });
    const snap = await readLoyaltySnapshot(sql, salonA, customerId);
    expect(snap.currentStamps).toBe(0);
    expect(snap.rewardAvailable).toBe(false);
  });

  it("keeps one winner when fifty bookings race for the same technician", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    const serviceId = await makeService(salonA, staffId, "Rennen");
    const customers = await Promise.all(Array.from({ length: 50 }, () => makeCustomer(salonA)));
    const results = await Promise.allSettled(
      customers.map((customerId) =>
        createAppointment(sql, actor, {
          salonId: salonA,
          staffId,
          customerId,
          serviceId,
          date: "2026-12-23",
          start: "09:00",
        }),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(49);
  });

  it("blocks the same technician across Jeannie and Juliet", async () => {
    const sql = getSql();
    const staffId = await makeStaff(salonA);
    await sql`
      INSERT INTO staff_salon_assignments (id, staff_id, salon_id)
      VALUES (${`asg_${randomUUID()}`}, ${staffId}, ${salonB})
    `;
    await sql`
      INSERT INTO weekly_shifts (id, staff_id, salon_id, iso_weekday, start_minute, end_minute)
      VALUES (${`shift_${randomUUID()}`}, ${staffId}, ${salonB}, 3, ${8 * 60}, ${20 * 60})
    `;
    const serviceA = await makeService(salonA, staffId, "Jeannie Slot");
    const serviceB = `svc_${randomUUID()}`;
    await sql`INSERT INTO services (id, name) VALUES (${serviceB}, 'Juliet Slot')`;
    await sql`
      INSERT INTO salon_services (salon_id, service_id, duration_minutes, price_cents)
      VALUES (${salonB}, ${serviceB}, 30, 4500)
    `;
    await sql`INSERT INTO staff_services (staff_id, service_id) VALUES (${staffId}, ${serviceB})`;
    const customerA = await makeCustomer(salonA);
    const customerB = await makeCustomer(salonB);
    await createAppointment(sql, actor, {
      salonId: salonA,
      staffId,
      customerId: customerA,
      serviceId: serviceA,
      date: "2026-12-23",
      start: "11:00",
    });
    await expect(
      createAppointment(sql, actor, {
        salonId: salonB,
        staffId,
        customerId: customerB,
        serviceId: serviceB,
        date: "2026-12-23",
        start: "11:00",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
