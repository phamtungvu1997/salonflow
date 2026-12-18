import { createHash } from "node:crypto";

import type { CreateAppointmentInput, GroupGuestInput } from "./booking";
import type { Db } from "./db";
import { BookingError } from "./time";

export type GroupAppointmentInput = {
  salonId: string;
  guests: GroupGuestInput[];
  source?: string;
  idempotencyKey?: string;
};

type Command = CreateAppointmentInput | GroupAppointmentInput;

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function guestFields(guest: GroupGuestInput) {
  return [
    guest.staffId, guest.customerId, guest.serviceId, guest.date, guest.start,
    guest.notes?.trim() || null, guest.resourceId,
  ];
}

// Fixed field order, independent of JS property order. Never persist guest names or notes here.
export function bookingFingerprint(input: Command) {
  const source = input.source?.trim() || "internal";
  if ("guests" in input) {
    return digest(["group", input.salonId, source, input.idempotencyKey, input.guests.map((guest) => [
      ...guestFields(guest), guest.displayName?.trim(), guest.basePriceCents, guest.idempotencyKey,
    ])]);
  }
  return digest([
    "single", input.salonId, source, ...guestFields(input), input.priceCentsOverride, input.bookingGroupId,
  ]);
}

function mismatch() {
  return new BookingError(409, "idempotency_mismatch", "Der Schlüssel gehört zu einer anderen Buchung.");
}

// The DB primary key is global. Scope opaque client keys by actor, salon and operation.
// Explicit guest keys identify the whole atomic group, never a reusable individual member.
export function bookingKeys(actor: string, input: Command) {
  const scoped = (kind: string, key: string) =>
    `booking-retry:v1:${digest([actor, input.salonId, kind, key])}`;
  const keys: string[] = [];
  if (input.idempotencyKey) {
    keys.push(scoped("guests" in input ? "group" : "single", input.idempotencyKey));
  }
  if ("guests" in input) {
    for (const guest of input.guests) {
      if (guest.idempotencyKey) keys.push(scoped("guest", guest.idempotencyKey));
    }
  }
  if (new Set(keys).size !== keys.length) throw mismatch();
  return keys.sort();
}

export async function withBookingRetry<T extends { appointmentId: string } | { appointmentIds: string[] }>(
  tx: Db,
  actor: string,
  input: Command,
  create: () => Promise<T>,
) {
  const keys = bookingKeys(actor, input);
  if (!keys.length) return { result: await create(), reused: false };

  // Lock first, then read in a fresh READ COMMITTED statement so concurrent losers
  // see the winner's receipt (or can create after a rollback).
  for (const key of keys) {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  const fingerprint = bookingFingerprint(input);
  const [existing] = await tx<{ request_fingerprint: string | null }[]>`
    SELECT request_fingerprint FROM idempotency_keys
    WHERE salon_id = ${input.salonId} AND key = ANY(${keys})
    LIMIT 1
  `;
  if (existing) {
    if (!existing.request_fingerprint) throw mismatch();
    const receipt = JSON.parse(existing.request_fingerprint) as { fingerprint: string; result: T };
    if (receipt.fingerprint !== fingerprint) throw mismatch();
    return { result: receipt.result, reused: true };
  }

  // Pre-v1 keys lack a full fingerprint. Never silently issue another booking
  // (or claim a successful replay) for an unverifiable legacy request.
  if (input.idempotencyKey) {
    const legacy = "guests" in input
      ? await tx`SELECT 1 FROM booking_groups
          WHERE salon_id = ${input.salonId} AND id = ${`bgrp_${input.idempotencyKey}`}`
      : await tx`SELECT 1 FROM idempotency_keys
          WHERE salon_id = ${input.salonId} AND key = ${input.idempotencyKey}`;
    if (legacy.length) throw mismatch();
  }

  const result = await create();
  const appointmentId = "appointmentId" in result ? result.appointmentId : result.appointmentIds[0];
  // The existing text column holds a digest and the immutable create response.
  // In particular, guest order and charged prices cannot be rebuilt from current appointment times.
  const receipt = JSON.stringify({ fingerprint, result });
  for (const key of keys) {
    await tx`
      INSERT INTO idempotency_keys (key, salon_id, appointment_id, request_fingerprint)
      VALUES (${key}, ${input.salonId}, ${appointmentId}, ${receipt})
    `;
  }
  return { result, reused: false };
}
