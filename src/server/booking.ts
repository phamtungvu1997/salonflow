import {
  addDays,
  BookingError,
  coversShift,
  formatMinutes,
  isoWeekday,
  minutesOfDay,
  zonedDateTimeToUtc,
} from "./time";
import { type GroupAppointmentInput, withBookingRetry } from "./booking-retry";
import type { Db } from "./db";
import { writeAudit } from "./audit";
import { recordBookingConflict } from "./conflicts";
import { enqueueNotification } from "./notifications";
import { isPublicHolidayClosed } from "./holidays";
import { attachRewardOnCreate, berlinVisitDate, syncLoyaltyForStatus } from "./loyalty";
import { recordOutbox } from "./outbox";

type ShiftRow = { start_minute: number; end_minute: number };

async function assertFacilityResource(tx: Db, salonId: string, resourceId: string) {
  const rows = await tx<{ id: string }[]>`
    SELECT id FROM resources
    WHERE id = ${resourceId}
      AND salon_id = ${salonId}
      AND active = true
      AND staff_id IS NULL
      AND resource_type IN ('room', 'place', 'equipment', 'pedi_chair')
    FOR UPDATE
  `;
  if (!rows[0]) {
    throw new BookingError(422, "resource", "Die Kabine oder das Gerät ist für diesen Salon nicht buchbar.");
  }
  return rows[0].id;
}

async function moveFutureBlocker(
  tx: Db,
  resourceId: string,
  capacity: number,
  start: Date,
  end: Date,
): Promise<number | null> {
  const overlapping = await tx<{ id: string; capacity_slot: number; start_at: Date; end_at: Date }[]>`
    SELECT id, capacity_slot, start_at, end_at
    FROM resource_allocations
    WHERE resource_id = ${resourceId}
      AND active
      AND start_at < ${end}
      AND end_at > ${start}
  `;
  const bySlot = new Map<number, { id: string; start_at: Date; end_at: Date }[]>();
  for (const row of overlapping) {
    const list = bySlot.get(row.capacity_slot) ?? [];
    list.push(row);
    bySlot.set(row.capacity_slot, list);
  }
  const now = Date.now();
  for (let slot = 0; slot < capacity; slot += 1) {
    const blockers = bySlot.get(slot) ?? [];
    if (blockers.length !== 1) continue;
    const blocker = blockers[0];
    if (blocker.start_at.getTime() <= now) continue;
    for (let alt = 0; alt < capacity; alt += 1) {
      if (alt === slot) continue;
      const busy = await tx<{ id: string }[]>`
        SELECT id FROM resource_allocations
        WHERE resource_id = ${resourceId}
          AND active
          AND capacity_slot = ${alt}
          AND start_at < ${blocker.end_at}
          AND end_at > ${blocker.start_at}
        LIMIT 1
      `;
      if (busy.length > 0) continue;
      await tx`UPDATE resource_allocations SET capacity_slot = ${alt} WHERE id = ${blocker.id}`;
      return slot;
    }
  }
  return null;
}

async function claimCapacitySlot(
  tx: Db,
  resourceId: string,
  start: Date,
  end: Date,
): Promise<number> {
  const resources = await tx<{ capacity: number }[]>`
    SELECT capacity FROM resources WHERE id = ${resourceId} FOR UPDATE
  `;
  const capacity = resources[0]?.capacity ?? 1;
  const taken = await tx<{ capacity_slot: number }[]>`
    SELECT capacity_slot
    FROM resource_allocations
    WHERE resource_id = ${resourceId}
      AND active
      AND start_at < ${end}
      AND end_at > ${start}
  `;
  const used = new Set(taken.map((row) => row.capacity_slot));
  for (let slot = 0; slot < capacity; slot += 1) {
    if (!used.has(slot)) return slot;
  }
  if (capacity > 1) {
    const freed = await moveFutureBlocker(tx, resourceId, capacity, start, end);
    if (freed !== null) return freed;
    throw new BookingError(409, "capacity", "Alle Plätze dieser Ressource sind in diesem Zeitraum belegt.");
  }
  throw new BookingError(409, "conflict", "Die Zeit ist bereits belegt.");
}

async function insertAllocation(
  tx: Db,
  resourceId: string,
  appointmentId: string,
  start: Date,
  end: Date,
) {
  const slot = await claimCapacitySlot(tx, resourceId, start, end);
  await tx`
    INSERT INTO resource_allocations (
      id, resource_id, appointment_id, start_at, end_at, active, capacity_slot
    ) VALUES (
      ${`alloc_${crypto.randomUUID()}`}, ${resourceId}, ${appointmentId}, ${start}, ${end}, true, ${slot}
    )
  `;
}

async function allocateRequiredResource(
  tx: Db,
  salonId: string,
  resourceType: string,
  appointmentId: string,
  start: Date,
  end: Date,
) {
  const rows = await tx<{ id: string }[]>`
    SELECT id FROM resources
    WHERE salon_id = ${salonId}
      AND resource_type = ${resourceType}
      AND active
      AND staff_id IS NULL
    ORDER BY id
    FOR UPDATE
  `;
  if (rows.length === 0) {
    throw new BookingError(409, "conflict", "Keine freie Ressource für diese Leistung.");
  }
  for (const row of rows) {
    try {
      await insertAllocation(tx, row.id, appointmentId, start, end);
      return;
    } catch (error) {
      if (error instanceof BookingError && error.code === "conflict") continue;
      throw error;
    }
  }
  throw new BookingError(409, "conflict", "Die Ressource ist ausgebucht.");
}

async function durationForStaff(
  tx: Db,
  staffId: string,
  serviceId: string,
  fallback: number,
) {
  const rows = await tx<{ duration_minutes: number }[]>`
    SELECT duration_minutes
    FROM technician_service_overrides
    WHERE staff_id = ${staffId} AND service_id = ${serviceId}
  `;
  return rows[0]?.duration_minutes ?? fallback;
}

function isExclusion(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "23P01"
  );
}

function isUnique(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "23505"
  );
}

async function shiftsFor(
  tx: Db,
  staffId: string,
  salonId: string,
  weekday: number,
): Promise<ShiftRow[]> {
  return tx<ShiftRow[]>`
    SELECT start_minute, end_minute
    FROM weekly_shifts
    WHERE staff_id = ${staffId} AND salon_id = ${salonId} AND iso_weekday = ${weekday}
  `;
}

async function assertBookableWindow(
  tx: Db,
  staffId: string,
  salonId: string,
  start: Date,
  end: Date,
  options?: { allowUnavailableOverride?: boolean },
) {
  if (isoWeekday(start) !== isoWeekday(end) || minutesOfDay(end) <= minutesOfDay(start)) {
    throw new BookingError(
      422,
      "outside_shift",
      "Der Termin muss an einem Arbeitstag innerhalb der Schicht liegen.",
    );
  }
  const shifts = await shiftsFor(tx, staffId, salonId, isoWeekday(start));
  if (!coversShift(
    shifts.map((shift) => ({
      startMinute: shift.start_minute,
      endMinute: shift.end_minute,
    })),
    minutesOfDay(start),
    minutesOfDay(end),
  )) {
    if (!options?.allowUnavailableOverride) {
      throw new BookingError(
        422,
        "outside_shift",
        "Außerhalb der Arbeitszeit oder in einer Pause.",
      );
    }
  }

  const overlappingAbsences = await tx<{ id: string }[]>`
    SELECT id
    FROM absences
    WHERE staff_id = ${staffId}
      AND salon_id = ${salonId}
      AND starts_at < ${end}
      AND ends_at > ${start}
    LIMIT 1
  `;
  if (overlappingAbsences.length > 0 && !options?.allowUnavailableOverride) {
    throw new BookingError(
      422,
      "absent",
      "Mitarbeiter ist in diesem Zeitraum als abwesend eingetragen.",
    );
  }
}

export async function listSalonStaffColumns(sql: Db, salonId: string) {
  const staff = await sql<{ id: string; display_name: string; color: string | null; other_salon: string | null }[]>`
    SELECT s.id, s.display_name, s.color,
      (
        SELECT sa.name FROM staff_salon_assignments o
        JOIN salons sa ON sa.id = o.salon_id
        WHERE o.staff_id = s.id AND o.salon_id <> ${salonId} AND o.active
        ORDER BY sa.name
        LIMIT 1
      ) AS other_salon
    FROM staff s
    JOIN staff_salon_assignments a ON a.staff_id = s.id AND a.salon_id = ${salonId} AND a.active
    WHERE s.active
    ORDER BY s.display_name
  `;
  return staff.map((member) => ({
    id: member.id,
    displayName: member.display_name,
    color: member.color ?? "#8fb4a8",
    otherSalonName: member.other_salon,
  }));
}

export const GROUP_DISCOUNT_PERCENT = 15;
export const GROUP_DISCOUNT_MIN_GUESTS = 3;

export function applyGroupDiscount(
  cents: number,
  guestCount: number,
  percent = GROUP_DISCOUNT_PERCENT,
): number {
  if (guestCount < GROUP_DISCOUNT_MIN_GUESTS || percent <= 0) return cents;
  return Math.round((cents * (100 - percent)) / 100);
}

export type CreateAppointmentInput = {
  salonId: string;
  staffId: string;
  customerId?: string;
  serviceId: string;
  date: string;
  start: string;
  notes?: string;
  idempotencyKey?: string;
  resourceId?: string;
  priceCentsOverride?: number;
  bookingGroupId?: string;
  source?: string;
  externalRef?: string;
  queueOnConflict?: boolean;
  conflictPayload?: Record<string, unknown>;
  walkInName?: string;
  addonMinutes?: number;
  addonPriceCents?: number;
  chainId?: string;
  legacySalonizedId?: string;
  technicianPreference?: "requested" | "any";
  allowHolidayOverride?: boolean;
};

async function createAppointmentInTx(
  tx: Db,
  actorUserId: string,
  input: CreateAppointmentInput,
) {
  const assigned = await tx`
    SELECT 1 FROM staff_salon_assignments
    WHERE staff_id = ${input.staffId} AND salon_id = ${input.salonId} AND active
  `;
  if (assigned.length === 0) {
    throw new BookingError(422, "staff_salon", "Mitarbeiter ist diesem Salon nicht zugeordnet.");
  }

  const source = input.source?.trim() || (input.walkInName ? "walk-in" : "internal");
  if (input.externalRef) {
    const existing = await tx<{ id: string }[]>`
      SELECT id FROM appointments
      WHERE source = ${source} AND external_ref = ${input.externalRef}
      LIMIT 1
    `;
    if (existing[0]) return { appointmentId: existing[0].id, priceCents: 0, reused: true as const };
  }
  if (input.legacySalonizedId) {
    const existing = await tx<{ id: string }[]>`
      SELECT id FROM appointments WHERE legacy_salonized_id = ${input.legacySalonizedId} LIMIT 1
    `;
    if (existing[0]) return { appointmentId: existing[0].id, priceCents: 0, reused: true as const };
  }

  let customerId = input.customerId;
  if (!customerId && input.walkInName?.trim()) {
    customerId = `cust_${crypto.randomUUID()}`;
    await tx`
      INSERT INTO customers (id, display_name, home_salon_id)
      VALUES (${customerId}, ${input.walkInName.trim()}, ${input.salonId})
    `;
  }
  if (!customerId) {
    throw new BookingError(422, "customer_fields", "Bitte eine Kundin oder Laufkundschaft angeben.");
  }

  const service = await tx<{
    name: string;
    duration_minutes: number;
    price_cents: number;
    buffer_after_minutes: number;
    required_resource_type: string | null;
  }[]>`
    SELECT s.name, ss.duration_minutes, ss.price_cents, ss.buffer_after_minutes,
           ss.required_resource_type
    FROM services s
    JOIN salon_services ss ON ss.service_id = s.id AND ss.salon_id = ${input.salonId} AND ss.active
    JOIN staff_services el ON el.service_id = s.id AND el.staff_id = ${input.staffId}
    WHERE s.id = ${input.serviceId} AND s.active
  `;
  if (!service[0]) {
    throw new BookingError(422, "ineligible", "Leistung ist für diesen Mitarbeiter nicht buchbar.");
  }

  const customer = await tx`
    SELECT 1 FROM customers
    WHERE id = ${customerId} AND home_salon_id = ${input.salonId}
  `;
  if (customer.length === 0) {
    throw new BookingError(422, "customer_salon", "Kunde gehört nicht zu diesem Salon.");
  }

  if ((source === "online" || source === "public") && !input.allowHolidayOverride) {
    if (await isPublicHolidayClosed(tx, input.salonId, input.date)) {
      throw new BookingError(422, "holiday", "An diesem Feiertag ist die Online-Buchung geschlossen.");
    }
  }

  const addonMinutes = Math.max(0, input.addonMinutes ?? 0);
  const bufferMinutes = Math.max(0, service[0].buffer_after_minutes ?? 0);
  const serviceMinutes = await durationForStaff(
    tx,
    input.staffId,
    input.serviceId,
    service[0].duration_minutes,
  );
  const start = zonedDateTimeToUtc(input.date, input.start);
  const end = new Date(start.getTime() + (serviceMinutes + addonMinutes) * 60_000);
  const allocationEnd = new Date(end.getTime() + bufferMinutes * 60_000);

  const resources = await tx<{ id: string }[]>`
    SELECT id FROM resources
    WHERE staff_id = ${input.staffId} AND resource_type = 'staff'
    FOR UPDATE
  `;
  if (!resources[0]) {
    throw new BookingError(422, "resource", "Keine buchbare Ressource für den Mitarbeiter.");
  }
  await assertBookableWindow(tx, input.staffId, input.salonId, start, allocationEnd);
  const held = await tx<{ id: string }[]>`
    SELECT id FROM appointment_holds
    WHERE staff_id = ${input.staffId}
      AND active
      AND expires_at > now()
      AND start_at < ${allocationEnd}
      AND end_at > ${start}
    LIMIT 1
  `;
  if (held[0]) {
    throw new BookingError(409, "hold", "Diese Zeit ist für eine Warteliste reserviert.");
  }

  const catalogCents = service[0].price_cents + Math.max(0, input.addonPriceCents ?? 0);
  let chargedCents = catalogCents;
  if (input.priceCentsOverride !== undefined) {
    if (input.priceCentsOverride < 0 || input.priceCentsOverride > Math.max(catalogCents, service[0].price_cents) * 2) {
      throw new BookingError(422, "price", "Der Angebotspreis liegt außerhalb des Katalogs.");
    }
    chargedCents = input.priceCentsOverride;
  }
  const appointmentId = `appt_${crypto.randomUUID()}`;
  const manageToken = crypto.randomUUID().replace(/-/g, "");
  const notes = input.notes?.trim() || null;
  const bookingGroupId = input.bookingGroupId ?? null;
  const technicianPreference = input.technicianPreference === "requested" ? "requested" : "any";
  await tx`
    INSERT INTO appointments (
      id, salon_id, customer_id, status, source, version, notes, start_at, end_at, booking_group_id,
      external_ref, walk_in, chain_id, legacy_salonized_id, technician_preference,
      effective_end_at, public_manage_token
    )
    VALUES (
      ${appointmentId}, ${input.salonId}, ${customerId}, 'booked', ${source}, 1, ${notes},
      ${start}, ${end}, ${bookingGroupId}, ${input.externalRef ?? null}, ${Boolean(input.walkInName)},
      ${input.chainId ?? null}, ${input.legacySalonizedId ?? null}, ${technicianPreference},
      ${allocationEnd}, ${manageToken}
    )
  `;
  await tx`
    INSERT INTO appointment_services (
      id, appointment_id, sequence, staff_id, title_snapshot, duration_minutes_snapshot,
      price_cents_snapshot, buffer_after_minutes
    ) VALUES (
      ${`item_${crypto.randomUUID()}`}, ${appointmentId}, 1, ${input.staffId},
      ${service[0].name}, ${serviceMinutes + addonMinutes}, ${chargedCents}, ${bufferMinutes}
    )
  `;
  await insertAllocation(tx, resources[0].id, appointmentId, start, allocationEnd);
  if (input.resourceId) {
    const facilityId = await assertFacilityResource(tx, input.salonId, input.resourceId);
    await insertAllocation(tx, facilityId, appointmentId, start, allocationEnd);
  } else if (service[0].required_resource_type) {
    await allocateRequiredResource(
      tx,
      input.salonId,
      service[0].required_resource_type,
      appointmentId,
      start,
      allocationEnd,
    );
  }
  await attachRewardOnCreate(tx, {
    salonId: input.salonId,
    customerId,
    appointmentId,
    source,
    actorUserId,
    bookingGroupId,
    higherPromo: input.priceCentsOverride !== undefined && input.priceCentsOverride < catalogCents,
  });
  await tx`
    INSERT INTO appointment_audit (id, appointment_id, actor_user_id, action)
    VALUES (${`audit_${crypto.randomUUID()}`}, ${appointmentId}, ${actorUserId}, 'create')
  `;
  await writeAudit(tx, {
    actorUserId,
    salonId: input.salonId,
    entityType: "appointment",
    entityId: appointmentId,
    action: "BOOKING_CREATED",
    summary: { source, staffId: input.staffId, start: input.start },
  });
  await recordOutbox(tx, input.salonId, appointmentId, "appointment.created");
  await enqueueNotification(tx, {
    salonId: input.salonId,
    templateKey: "booking_confirmation",
    idempotencyKey: `confirm:${appointmentId}`,
    payload: { appointmentId, source, manageToken },
  });
  return { appointmentId, priceCents: chargedCents };
}

export async function createAppointment(
  sql: Db,
  actorUserId: string,
  input: CreateAppointmentInput,
) {
  try {
    return await sql.begin(async (tx) => {
      const { result, reused } = await withBookingRetry(tx, actorUserId, input, () =>
        createAppointmentInTx(tx, actorUserId, input),
      );
      const already = reused || ("reused" in result && result.reused);
      return already
        ? { appointmentId: result.appointmentId, reused: true as const }
        : { ...result, reused: false as const };
    });
  } catch (error) {
    if (input.queueOnConflict && (isExclusion(error) || (error instanceof BookingError && error.code === "conflict"))) {
      const conflictId = await recordBookingConflict(sql, input);
      return { appointmentId: "", conflictId, queued: true as const, reused: false as const };
    }
    if (error instanceof BookingError) throw error;
    if (isUnique(error) && input.externalRef) {
      const source = input.source?.trim() || "internal";
      const rows = await sql<{ id: string }[]>`
        SELECT id FROM appointments
        WHERE source = ${source} AND external_ref = ${input.externalRef}
        LIMIT 1
      `;
      if (rows[0]) return { appointmentId: rows[0].id, reused: true as const };
    }
    if (isExclusion(error)) {
      throw new BookingError(409, "conflict", "Die Zeit ist bereits belegt.");
    }
    throw error;
  }
}

export type GroupGuestInput = {
  staffId: string;
  serviceId: string;
  date: string;
  start: string;
  customerId?: string;
  displayName?: string;
  notes?: string;
  resourceId?: string;
  /** Pre-group base price (catalog or marketing quote). Discount applied when group qualifies. */
  basePriceCents?: number;
  idempotencyKey?: string;
};

async function resolveGroupCustomerId(
  tx: Db,
  salonId: string,
  guest: GroupGuestInput,
): Promise<string> {
  if (guest.customerId) {
    const existing = await tx<{ id: string }[]>`
      SELECT id FROM customers
      WHERE id = ${guest.customerId} AND home_salon_id = ${salonId}
      LIMIT 1
    `;
    if (!existing[0]) {
      throw new BookingError(422, "customer_salon", "Kunde gehört nicht zu diesem Salon.");
    }
    return existing[0].id;
  }
  const name = guest.displayName?.trim();
  if (!name) {
    throw new BookingError(422, "customer_fields", "Bitte den Namen der Kundin angeben.");
  }
  const matched = await tx<{ id: string }[]>`
    SELECT id FROM customers
    WHERE home_salon_id = ${salonId}
      AND archived_at IS NULL
      AND lower(display_name) = lower(${name})
    ORDER BY created_at ASC
    LIMIT 1
  `;
  if (matched[0]) return matched[0].id;
  const customerId = `cust_${crypto.randomUUID()}`;
  await tx`
    INSERT INTO customers (id, display_name, home_salon_id)
    VALUES (${customerId}, ${name}, ${salonId})
  `;
  return customerId;
}

export async function createGroupAppointment(
  sql: Db,
  actorUserId: string,
  input: GroupAppointmentInput,
) {
  if (input.guests.length < GROUP_DISCOUNT_MIN_GUESTS) {
    throw new BookingError(
      422,
      "group_size",
      `Eine Gruppe braucht mindestens ${GROUP_DISCOUNT_MIN_GUESTS} Personen für den Gruppenrabatt.`,
    );
  }

  try {
    return await sql.begin(async (tx) => {
      const { result, reused } = await withBookingRetry(tx, actorUserId, input, () =>
        createGroupInTx(tx, actorUserId, input),
      );
      if (reused) return { ...result, reused: true as const };
      return {
        ...result,
        reused: false as const,
        appointments: result.appointments.map((item) => ({ ...item, reused: false })),
      };
    });
  } catch (error) {
    if (error instanceof BookingError) throw error;
    if (isExclusion(error)) {
      throw new BookingError(409, "conflict", "Die Zeit ist bereits belegt.");
    }
    throw error;
  }
}

async function createGroupInTx(tx: Db, actorUserId: string, input: GroupAppointmentInput) {
  // Lock all staff first, then facilities, independent of guest order. This matches
  // single creates and avoids deadlocks between groups listing staff in reverse.
  const staffIds = input.guests.map((guest) => guest.staffId);
  const facilityIds = input.guests.flatMap((guest) => guest.resourceId ? [guest.resourceId] : []);
  await tx`
    SELECT id FROM resources
    WHERE (resource_type = 'staff' AND staff_id = ANY(${staffIds}))
       OR (salon_id = ${input.salonId} AND staff_id IS NULL AND id = ANY(${facilityIds}::text[]))
    ORDER BY (resource_type = 'staff') DESC, id
    FOR UPDATE
  `;
  const guestCount = input.guests.length;
  const salonDiscount = await tx<{ group_discount_percent: number }[]>`
    SELECT group_discount_percent FROM salons WHERE id = ${input.salonId}
  `;
  const discountPercent = salonDiscount[0]?.group_discount_percent ?? GROUP_DISCOUNT_PERCENT;
  const bookingGroupId = `bgrp_${crypto.randomUUID()}`;
  await tx`
    INSERT INTO booking_groups (id, salon_id, created_by, guest_count, discount_percent)
    VALUES (${bookingGroupId}, ${input.salonId}, ${actorUserId}, ${guestCount}, ${discountPercent})
  `;

  const appointments: { appointmentId: string; priceCents: number }[] = [];
  for (const guest of input.guests) {
    const customerId = await resolveGroupCustomerId(tx, input.salonId, guest);
    const catalog = await tx<{ price_cents: number }[]>`
      SELECT ss.price_cents
      FROM salon_services ss
      WHERE ss.salon_id = ${input.salonId} AND ss.service_id = ${guest.serviceId} AND ss.active
      LIMIT 1
    `;
    const baseCents = guest.basePriceCents ?? catalog[0]?.price_cents;
    if (baseCents === undefined) {
      throw new BookingError(422, "ineligible", "Leistung ist für diesen Salon nicht buchbar.");
    }
    const notes = [guest.notes?.trim(), `Gruppenrabatt -${discountPercent}%`].filter(Boolean).join(" · ");
    const created = await createAppointmentInTx(tx, actorUserId, {
      salonId: input.salonId,
      staffId: guest.staffId,
      customerId,
      serviceId: guest.serviceId,
      date: guest.date,
      start: guest.start,
      notes,
      resourceId: guest.resourceId,
      priceCentsOverride: applyGroupDiscount(baseCents, guestCount, discountPercent),
      bookingGroupId,
      source: input.source ?? "internal",
    });
    appointments.push(created);
  }

  await recordOutbox(tx, input.salonId, bookingGroupId, "booking_group.created");
  return {
    bookingGroupId,
    discountPercent,
    appointmentIds: appointments.map((item) => item.appointmentId),
    appointments,
  };
}

export async function rescheduleAppointment(
  sql: Db,
  actorUserId: string,
  input: {
    appointmentId: string;
    expectedVersion: number;
    date: string;
    start: string;
    serviceId?: string;
    staffId?: string;
    durationMinutes?: number;
    status?: "booked" | "confirmed" | "arrived" | "in_progress" | "completed" | "no_show";
    allowUnavailableOverride?: boolean;
    idempotencyKey?: string;
  },
) {
  try {
    return await sql.begin(async (tx) => {
      if (input.idempotencyKey) {
        await tx`
          SELECT pg_advisory_xact_lock(hashtextextended(${`reschedule:${input.appointmentId}:${input.idempotencyKey}`}, 0))
        `;
      }
      const rows = await tx<{
        version: number;
        salon_id: string;
        customer_id: string;
        status: string;
        source: string;
        start_at: Date;
        staff_id: string;
        title_snapshot: string;
        duration_minutes_snapshot: number;
        price_cents_snapshot: number;
        buffer_after_minutes: number;
      }[]>`
        SELECT a.version, a.salon_id, a.customer_id, a.status, a.source, a.start_at, i.staff_id,
               i.title_snapshot, i.duration_minutes_snapshot, i.price_cents_snapshot,
               i.buffer_after_minutes
        FROM appointments a
        JOIN appointment_services i ON i.appointment_id = a.id AND i.sequence = 1
        WHERE a.id = ${input.appointmentId}
        FOR UPDATE
      `;
      const current = rows[0];
      if (!current || current.status === "cancelled") {
        throw new BookingError(404, "missing", "Termin nicht gefunden.");
      }
      if (current.version !== input.expectedVersion) {
        throw new BookingError(409, "version", "Der Termin wurde inzwischen geändert.");
      }

      const nextStaffId = input.staffId || current.staff_id;
      let nextTitle = current.title_snapshot;
      let nextDuration = input.durationMinutes ?? current.duration_minutes_snapshot;
      let nextPriceCents = current.price_cents_snapshot;
      let nextBuffer = current.buffer_after_minutes ?? 0;
      let requiredResourceType: string | null = null;

      if (input.staffId && input.staffId !== current.staff_id) {
        const assigned = await tx`
          SELECT 1 FROM staff_salon_assignments
          WHERE staff_id = ${nextStaffId} AND salon_id = ${current.salon_id} AND active
        `;
        if (assigned.length === 0) {
          throw new BookingError(422, "staff_salon", "Mitarbeiter ist diesem Salon nicht zugeordnet.");
        }
        // When reassigning to another employee without changing serviceId, verify the target employee is eligible for the appointment's service if it exists in catalog
        if (!input.serviceId) {
          const catalogService = await tx<{ id: string }[]>`
            SELECT s.id
            FROM services s
            JOIN salon_services ss ON ss.service_id = s.id AND ss.salon_id = ${current.salon_id}
            WHERE s.name = ${current.title_snapshot}
            LIMIT 1
          `;
          if (catalogService[0]) {
            const eligible = await tx`
              SELECT 1 FROM staff_services
              WHERE service_id = ${catalogService[0].id} AND staff_id = ${nextStaffId}
            `;
            if (eligible.length === 0) {
              throw new BookingError(
                422,
                "ineligible",
                "Leistung ist für diesen Mitarbeiter nicht buchbar.",
              );
            }
          }
        }
      }

      if (input.serviceId) {
        const svc = await tx<{
          name: string;
          duration_minutes: number;
          price_cents: number;
          buffer_after_minutes: number;
          required_resource_type: string | null;
        }[]>`
          SELECT s.name, ss.duration_minutes, ss.price_cents, ss.buffer_after_minutes,
                 ss.required_resource_type
          FROM services s
          JOIN salon_services ss ON ss.service_id = s.id AND ss.salon_id = ${current.salon_id} AND ss.active
          JOIN staff_services el ON el.service_id = s.id AND el.staff_id = ${nextStaffId}
          WHERE s.id = ${input.serviceId} AND s.active
        `;
        if (!svc[0]) {
          throw new BookingError(422, "ineligible", "Leistung ist für diesen Mitarbeiter nicht buchbar.");
        }
        nextTitle = svc[0].name;
        if (input.durationMinutes === undefined) {
          nextDuration = await durationForStaff(
            tx,
            nextStaffId,
            input.serviceId,
            svc[0].duration_minutes,
          );
        }
        nextPriceCents = svc[0].price_cents;
        nextBuffer = svc[0].buffer_after_minutes ?? 0;
        requiredResourceType = svc[0].required_resource_type;
      }

      const start = zonedDateTimeToUtc(input.date, input.start);
      const end = new Date(start.getTime() + nextDuration * 60_000);
      const allocationEnd = new Date(end.getTime() + Math.max(0, nextBuffer) * 60_000);
      await assertBookableWindow(tx, nextStaffId, current.salon_id, start, allocationEnd, {
        allowUnavailableOverride: input.allowUnavailableOverride,
      });
      const resources = await tx<{ id: string }[]>`
        SELECT id FROM resources WHERE staff_id = ${nextStaffId} AND resource_type = 'staff' FOR UPDATE
      `;
      if (!resources[0]) {
        throw new BookingError(422, "resource", "Keine buchbare Ressource für den Mitarbeiter.");
      }
      const facilityRows = await tx<{ resource_id: string }[]>`
        SELECT ra.resource_id
        FROM resource_allocations ra
        JOIN resources r ON r.id = ra.resource_id
        WHERE ra.appointment_id = ${input.appointmentId}
          AND ra.active
          AND r.resource_type <> 'staff'
      `;
      await tx`
        UPDATE resource_allocations SET active = false
        WHERE appointment_id = ${input.appointmentId} AND active
      `;
      await insertAllocation(tx, resources[0].id, input.appointmentId, start, allocationEnd);
      for (const facility of facilityRows) {
        const facilityId = await assertFacilityResource(tx, current.salon_id, facility.resource_id);
        await insertAllocation(tx, facilityId, input.appointmentId, start, allocationEnd);
      }
      if (requiredResourceType && facilityRows.length === 0) {
        await allocateRequiredResource(
          tx,
          current.salon_id,
          requiredResourceType,
          input.appointmentId,
          start,
          allocationEnd,
        );
      }
      await tx`
        UPDATE appointment_services
        SET staff_id = ${nextStaffId},
            title_snapshot = ${nextTitle},
            duration_minutes_snapshot = ${nextDuration},
            price_cents_snapshot = ${nextPriceCents},
            buffer_after_minutes = ${nextBuffer}
        WHERE appointment_id = ${input.appointmentId} AND sequence = 1
      `;
      const nextStatus = input.status ?? current.status;
      if (nextStatus !== current.status) {
        await syncLoyaltyForStatus(tx, {
          appointmentId: input.appointmentId,
          salonId: current.salon_id,
          customerId: current.customer_id,
          source: current.source,
          startAt: start,
          previousStatus: current.status,
          nextStatus,
          actorUserId,
        });
      }
      await tx`
        UPDATE appointments
        SET start_at = ${start},
            end_at = ${end},
            effective_end_at = ${allocationEnd},
            status = ${nextStatus},
            version = version + 1,
            updated_at = now()
        WHERE id = ${input.appointmentId}
      `;
      const auditAction =
        input.status === "no_show" && current.status !== "no_show"
          ? "no_show"
          : input.allowUnavailableOverride
            ? "reschedule_override"
            : "reschedule";
      const auditDetail = input.allowUnavailableOverride
        ? `${input.start} (${nextStaffId}, außerhalb regulärer Verfügbarkeit bestätigt)`
        : `${input.start} (${nextStaffId})`;
      await tx`
        INSERT INTO appointment_audit (id, appointment_id, actor_user_id, action, detail)
        VALUES (${`audit_${crypto.randomUUID()}`}, ${input.appointmentId}, ${actorUserId}, ${auditAction}, ${auditDetail})
      `;
      await recordOutbox(tx, current.salon_id, input.appointmentId, "appointment.rescheduled");
      return {
        appointmentId: input.appointmentId,
        version: current.version + 1,
        status: nextStatus,
        staffId: nextStaffId,
        startMinute: minutesOfDay(start),
        endMinute: minutesOfDay(end),
      };
    });
  } catch (error) {
    if (error instanceof BookingError) throw error;
    if (isExclusion(error)) {
      throw new BookingError(409, "conflict", "Die neue Zeit ist bereits belegt.");
    }
    throw error;
  }
}

export async function markAppointmentNoShow(
  sql: Db,
  actorUserId: string,
  input: { appointmentId: string; expectedVersion: number },
) {
  return sql.begin(async (tx) => {
    const rows = await tx<{
      version: number;
      status: string;
      salon_id: string;
      customer_id: string | null;
      source: string;
      start_at: Date | null;
    }[]>`
      SELECT version, status, salon_id, customer_id, source, start_at
      FROM appointments WHERE id = ${input.appointmentId} FOR UPDATE
    `;
    const current = rows[0];
    if (!current || current.status === "cancelled") {
      throw new BookingError(404, "missing", "Termin nicht gefunden.");
    }
    if (current.version !== input.expectedVersion) {
      throw new BookingError(409, "version", "Der Termin wurde inzwischen geändert.");
    }
    if (current.start_at) {
      await syncLoyaltyForStatus(tx, {
        appointmentId: input.appointmentId,
        salonId: current.salon_id,
        customerId: current.customer_id,
        source: current.source,
        startAt: current.start_at,
        previousStatus: current.status,
        nextStatus: "no_show",
        actorUserId,
      });
    }
    // IMPORTANT (Master Architecture V2): no_show retains active resource allocation (does NOT release time)
    await tx`
      UPDATE appointments
      SET status = 'no_show', version = version + 1, updated_at = now()
      WHERE id = ${input.appointmentId}
    `;
    await tx`
      UPDATE customers
      SET no_show_count = no_show_count + 1
      WHERE id = (SELECT customer_id FROM appointments WHERE id = ${input.appointmentId})
    `;
    await tx`
      INSERT INTO appointment_audit (id, appointment_id, actor_user_id, action)
      VALUES (${`audit_${crypto.randomUUID()}`}, ${input.appointmentId}, ${actorUserId}, 'no_show')
    `;
    await recordOutbox(tx, current.salon_id, input.appointmentId, "appointment.no_show");
    return {
      appointmentId: input.appointmentId,
      version: current.version + 1,
      status: "no_show" as const,
    };
  });
}

export async function cancelAppointment(
  sql: Db,
  actorUserId: string,
  input: { appointmentId: string; expectedVersion: number },
) {
  return sql.begin(async (tx) => {
    const rows = await tx<{
      version: number;
      status: string;
      salon_id: string;
      customer_id: string | null;
      source: string;
      start_at: Date | null;
      end_at: Date | null;
      staff_id: string | null;
    }[]>`
      SELECT a.version, a.status, a.salon_id, a.customer_id, a.source, a.start_at, a.end_at, i.staff_id
      FROM appointments a
      LEFT JOIN appointment_services i ON i.appointment_id = a.id AND i.sequence = 1
      WHERE a.id = ${input.appointmentId}
      FOR UPDATE OF a
    `;
    const current = rows[0];
    if (!current) throw new BookingError(404, "missing", "Termin nicht gefunden.");
    if (current.version !== input.expectedVersion) {
      throw new BookingError(409, "version", "Der Termin wurde inzwischen geändert.");
    }
    if (current.start_at && current.status !== "cancelled") {
      await syncLoyaltyForStatus(tx, {
        appointmentId: input.appointmentId,
        salonId: current.salon_id,
        customerId: current.customer_id,
        source: current.source,
        startAt: current.start_at,
        previousStatus: current.status,
        nextStatus: "cancelled",
        actorUserId,
      });
    }
    await tx`
      UPDATE resource_allocations SET active = false
      WHERE appointment_id = ${input.appointmentId} AND active
    `;
    await tx`
      UPDATE appointments
      SET status = 'cancelled', version = version + 1, updated_at = now()
      WHERE id = ${input.appointmentId}
    `;
    await tx`
      INSERT INTO appointment_audit (id, appointment_id, actor_user_id, action)
      VALUES (${`audit_${crypto.randomUUID()}`}, ${input.appointmentId}, ${actorUserId}, 'cancel')
    `;
    await writeAudit(tx, {
      actorUserId,
      salonId: current.salon_id,
      entityType: "appointment",
      entityId: input.appointmentId,
      action: "BOOKING_CANCELLED",
    });
    const freedMinutes = current.start_at && current.end_at
      ? Math.round((current.end_at.getTime() - current.start_at.getTime()) / 60_000)
      : 0;
    const matches = freedMinutes > 0
      ? await tx<{ id: string; customer_name: string }[]>`
          SELECT id, customer_name FROM waiting_list_entries
          WHERE salon_id = ${current.salon_id}
            AND status = 'ACTIVE'
            AND duration_minutes <= ${freedMinutes}
            AND (staff_id IS NULL OR staff_id = ${current.staff_id})
          ORDER BY created_at ASC
          LIMIT 5
        `
      : [];
    await recordOutbox(tx, current.salon_id, input.appointmentId, "appointment.cancelled");
    await enqueueNotification(tx, {
      salonId: current.salon_id,
      templateKey: "booking_cancelled",
      idempotencyKey: `cancel:${input.appointmentId}:${current.version + 1}`,
      payload: { appointmentId: input.appointmentId },
    });
    return {
      appointmentId: input.appointmentId,
      version: current.version + 1,
      waitlistMatches: matches.map((row) => ({ id: row.id, customerName: row.customer_name })),
    };
  });
}

export async function createChainedVisit(
  sql: Db,
  actorUserId: string,
  input: {
    salonId: string;
    customerId: string;
    date: string;
    start: string;
    steps: { staffId: string; serviceId: string; addonMinutes?: number; addonPriceCents?: number }[];
  },
) {
  if (input.steps.length < 2) {
    throw new BookingError(422, "chain", "Eine Kette braucht mindestens zwei Leistungen.");
  }
  try {
    return await sql.begin(async (tx) => {
      const chainId = `chain_${crypto.randomUUID()}`;
      let cursor = input.start;
      const appointments: { appointmentId: string; priceCents: number }[] = [];
      for (const step of input.steps) {
        const created = await createAppointmentInTx(tx, actorUserId, {
          salonId: input.salonId,
          customerId: input.customerId,
          date: input.date,
          start: cursor,
          staffId: step.staffId,
          serviceId: step.serviceId,
          addonMinutes: step.addonMinutes,
          addonPriceCents: step.addonPriceCents,
          chainId,
          source: "internal",
        });
        const rows = await tx<{ end_at: Date }[]>`
          SELECT end_at FROM appointments WHERE id = ${created.appointmentId}
        `;
        cursor = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Europe/Berlin",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(rows[0].end_at);
        appointments.push({ appointmentId: created.appointmentId, priceCents: created.priceCents });
      }
      return { chainId, appointments };
    });
  } catch (error) {
    if (error instanceof BookingError) throw error;
    if (isExclusion(error)) throw new BookingError(409, "conflict", "Die Zeit ist bereits belegt.");
    throw error;
  }
}

async function completeLockedAppointment(
  tx: Db,
  actorUserId: string,
  row: {
    id: string;
    version: number;
    status: string;
    salon_id: string;
    customer_id: string | null;
    source: string;
    start_at: Date;
  },
) {
  if (row.status === "completed") return { version: row.version, changed: false };
  if (row.status === "cancelled" || row.status === "no_show") {
    throw new BookingError(422, "status", "Dieser Termin kann nicht abgeschlossen werden.");
  }
  await syncLoyaltyForStatus(tx, {
    appointmentId: row.id,
    salonId: row.salon_id,
    customerId: row.customer_id,
    source: row.source,
    startAt: row.start_at,
    previousStatus: row.status,
    nextStatus: "completed",
    actorUserId,
  });
  await tx`
    UPDATE appointments
    SET status = 'completed', version = version + 1, updated_at = now()
    WHERE id = ${row.id}
  `;
  await tx`
    INSERT INTO appointment_audit (id, appointment_id, actor_user_id, action)
    VALUES (${`audit_${crypto.randomUUID()}`}, ${row.id}, ${actorUserId}, 'complete')
  `;
  await recordOutbox(tx, row.salon_id, row.id, "appointment.completed");
  return { version: row.version + 1, changed: true };
}

export async function completeAppointment(
  sql: Db,
  actorUserId: string,
  input: { appointmentId: string; expectedVersion: number },
) {
  return sql.begin(async (tx) => {
    const rows = await tx<{
      id: string;
      version: number;
      status: string;
      salon_id: string;
      customer_id: string | null;
      source: string;
      start_at: Date | null;
    }[]>`
      SELECT id, version, status, salon_id, customer_id, source, start_at
      FROM appointments WHERE id = ${input.appointmentId}
      FOR UPDATE
    `;
    const current = rows[0];
    if (!current?.start_at) throw new BookingError(404, "missing", "Termin nicht gefunden.");
    if (current.version !== input.expectedVersion) {
      throw new BookingError(409, "version", "Der Termin wurde inzwischen geändert.");
    }
    if (current.status === "completed") {
      return { appointmentId: current.id, version: current.version, status: "completed" as const, idempotent: true as const };
    }
    const done = await completeLockedAppointment(tx, actorUserId, { ...current, start_at: current.start_at });
    return {
      appointmentId: current.id,
      version: done.version,
      status: "completed" as const,
      idempotent: false as const,
    };
  });
}

export async function completeOpenVisitsForDay(
  sql: Db,
  actorUserId: string,
  input: { salonId: string; date: string },
) {
  const bounds = dayBounds(input.date);
  return sql.begin(async (tx) => {
    const rows = await tx<{
      id: string;
      version: number;
      status: string;
      salon_id: string;
      customer_id: string | null;
      source: string;
      start_at: Date;
    }[]>`
      SELECT id, version, status, salon_id, customer_id, source, start_at
      FROM appointments
      WHERE salon_id = ${input.salonId}
        AND status IN ('booked', 'confirmed', 'arrived', 'in_progress')
        AND start_at >= ${bounds.start}
        AND start_at < ${bounds.end}
      ORDER BY customer_id, start_at
      FOR UPDATE
    `;
    let completed = 0;
    for (const row of rows) {
      const done = await completeLockedAppointment(tx, actorUserId, row);
      if (done.changed) completed += 1;
    }
    return { completed };
  });
}

export async function updateAppointmentNotes(
  sql: Db,
  input: { appointmentId: string; salonId: string; notes: string | null },
) {
  const rows = await sql<{ id: string }[]>`
    UPDATE appointments
    SET notes = ${input.notes}, updated_at = now()
    WHERE id = ${input.appointmentId} AND salon_id = ${input.salonId}
    RETURNING id
  `;
  if (!rows[0]) throw new BookingError(404, "missing", "Termin nicht gefunden.");
}

export async function rebookWeeksAhead(
  sql: Db,
  actorUserId: string,
  input: { appointmentId: string; weeks: 2 | 3 | 4 },
) {
  if (![2, 3, 4].includes(input.weeks)) {
    throw new BookingError(422, "weeks", "Nur +2, +3 oder +4 Wochen.");
  }
  const rows = await sql<{
    salon_id: string;
    customer_id: string;
    staff_id: string;
    title_snapshot: string;
    notes: string | null;
    start_at: Date;
    technician_preference: "requested" | "any";
    formula_notes: string | null;
    formula_color: string | null;
  }[]>`
    SELECT a.salon_id, a.customer_id, i.staff_id, i.title_snapshot, a.notes, a.start_at,
           a.technician_preference, c.formula_notes, c.formula_color
    FROM appointments a
    JOIN appointment_services i ON i.appointment_id = a.id AND i.sequence = 1
    JOIN customers c ON c.id = a.customer_id
    WHERE a.id = ${input.appointmentId}
  `;
  const current = rows[0];
  if (!current) throw new BookingError(404, "missing", "Termin nicht gefunden.");
  const services = await sql<{ id: string }[]>`
    SELECT s.id
    FROM services s
    JOIN salon_services ss ON ss.service_id = s.id AND ss.salon_id = ${current.salon_id} AND ss.active
    JOIN staff_services el ON el.service_id = s.id AND el.staff_id = ${current.staff_id}
    WHERE s.name = ${current.title_snapshot} AND s.active
    LIMIT 1
  `;
  if (!services[0]) {
    throw new BookingError(422, "ineligible", "Leistung ist für diesen Mitarbeiter nicht mehr buchbar.");
  }
  const formula = [current.formula_color, current.formula_notes].filter(Boolean).join(" · ");
  const notes = [current.notes?.trim(), formula ? `Formel: ${formula}` : ""].filter(Boolean).join("\n");
  const date = addDays(berlinVisitDate(current.start_at), input.weeks * 7);
  return createAppointment(sql, actorUserId, {
    salonId: current.salon_id,
    staffId: current.staff_id,
    customerId: current.customer_id,
    serviceId: services[0].id,
    date,
    start: formatMinutes(minutesOfDay(current.start_at)),
    notes: notes || undefined,
    technicianPreference: current.technician_preference,
    source: "internal",
  });
}

export async function listRescueColleagues(sql: Db, salonId: string, absenceId: string) {
  const absences = await sql<{ staff_id: string; starts_at: Date; ends_at: Date; reason: string | null }[]>`
    SELECT staff_id, starts_at, ends_at, reason
    FROM absences
    WHERE id = ${absenceId} AND salon_id = ${salonId}
  `;
  const absence = absences[0];
  if (!absence) return { appointments: [] };
  const sick = /krank|sick/i.test(absence.reason ?? "");
  if (!sick) return { appointments: [] };
  const visits = await sql<{
    id: string;
    version: number;
    customer_name: string;
    service_name: string;
    start_at: Date;
  }[]>`
    SELECT a.id, a.version, c.display_name AS customer_name, i.title_snapshot AS service_name, a.start_at
    FROM appointments a
    JOIN appointment_services i ON i.appointment_id = a.id AND i.sequence = 1
    JOIN customers c ON c.id = a.customer_id
    WHERE a.salon_id = ${salonId}
      AND i.staff_id = ${absence.staff_id}
      AND a.status IN ('booked', 'confirmed', 'arrived', 'in_progress')
      AND a.start_at < ${absence.ends_at}
      AND a.end_at > ${absence.starts_at}
    ORDER BY a.start_at
  `;
  const appointments = [];
  for (const visit of visits) {
    const candidates = await sql<{ id: string; display_name: string }[]>`
      SELECT s.id, s.display_name
      FROM staff s
      JOIN staff_salon_assignments a ON a.staff_id = s.id AND a.salon_id = ${salonId} AND a.active
      JOIN staff_services ss ON ss.staff_id = s.id
      JOIN services svc ON svc.id = ss.service_id AND svc.name = ${visit.service_name}
      WHERE s.active
        AND s.id <> ${absence.staff_id}
        AND NOT EXISTS (
          SELECT 1 FROM absences ab
          WHERE ab.staff_id = s.id AND ab.salon_id = ${salonId}
            AND ab.starts_at < ${visit.start_at} + interval '1 minute'
            AND ab.ends_at > ${visit.start_at}
        )
        AND NOT EXISTS (
          SELECT 1
          FROM appointments other
          JOIN appointment_services oi ON oi.appointment_id = other.id AND oi.sequence = 1
          WHERE oi.staff_id = s.id
            AND other.status NOT IN ('cancelled')
            AND other.start_at < (SELECT end_at FROM appointments WHERE id = ${visit.id})
            AND other.end_at > ${visit.start_at}
        )
      ORDER BY s.display_name
    `;
    appointments.push({
      appointmentId: visit.id,
      version: visit.version,
      customerName: visit.customer_name,
      serviceName: visit.service_name,
      date: berlinVisitDate(visit.start_at),
      start: formatMinutes(minutesOfDay(visit.start_at)),
      candidates: candidates.map((person) => ({ staffId: person.id, displayName: person.display_name })),
    });
  }
  return { appointments };
}

export function dayBounds(date: string) {
  return {
    start: zonedDateTimeToUtc(date, "00:00"),
    end: zonedDateTimeToUtc(addDays(date, 1), "00:00"),
  };
}
