import type { Db } from "./db";

type ConflictInput = {
  salonId: string;
  staffId: string;
  serviceId: string;
  date: string;
  start: string;
  customerId?: string;
  source?: string;
  externalRef?: string;
  conflictPayload?: Record<string, unknown>;
};

export async function recordBookingConflict(sql: Db, input: ConflictInput) {
  const source = input.source?.trim() || "internal";
  const externalRef = input.externalRef ?? null;
  const payload = JSON.stringify({
    staffId: input.staffId,
    date: input.date,
    start: input.start,
    serviceId: input.serviceId,
    customerId: input.customerId ?? null,
    ...(input.conflictPayload ?? {}),
  });
  if (externalRef) {
    const inserted = await sql<{ id: string }[]>`
      INSERT INTO booking_conflicts (id, salon_id, source, external_ref, status, payload)
      VALUES (
        ${`cnf_${crypto.randomUUID()}`}, ${input.salonId}, ${source}, ${externalRef}, 'OPEN', ${payload}
      )
      ON CONFLICT (source, external_ref) WHERE status = 'OPEN' AND external_ref IS NOT NULL
      DO NOTHING
      RETURNING id
    `;
    if (inserted[0]) return inserted[0].id;
    const existing = await sql<{ id: string }[]>`
      SELECT id FROM booking_conflicts
      WHERE source = ${source} AND external_ref = ${externalRef} AND status = 'OPEN'
      LIMIT 1
    `;
    if (existing[0]) return existing[0].id;
  }
  const rows = await sql<{ id: string }[]>`
    INSERT INTO booking_conflicts (id, salon_id, source, external_ref, status, payload)
    VALUES (
      ${`cnf_${crypto.randomUUID()}`}, ${input.salonId}, ${source}, ${externalRef}, 'OPEN', ${payload}
    )
    RETURNING id
  `;
  return rows[0].id;
}
