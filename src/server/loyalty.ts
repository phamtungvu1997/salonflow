import { randomBytes } from "node:crypto";

import type { Db } from "./db";
import { writeAudit } from "./audit";
import { enqueueNotification } from "./notifications";
import { BookingError } from "./time";

/**
 * App sources mapped onto the config vocabulary.
 * eligible_sources defaults to reception, online, and walk-in. Treatwell and
 * Salonized imports stay out, so historical visits never mint a 5 € reward.
 */
const SOURCE_MAP: Record<string, string> = {
  internal: "reception",
  reception: "reception",
  online: "online",
  public: "online",
  "walk-in": "walk-in",
  walkin: "walk-in",
  treatwell: "treatwell",
  salonized: "salonized",
};

export function canonicalLoyaltySource(source: string): string {
  const key = source.trim().toLowerCase();
  return SOURCE_MAP[key] ?? key;
}

export function berlinVisitDate(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

type ConfigRow = {
  enabled: boolean;
  stamps_required: number;
  reward_amount_cents: number;
  earn_stamp_on_redemption_visit: boolean;
  eligible_sources: string[];
};

type CardRow = {
  id: string;
  salon_id: string;
  customer_id: string;
  current_stamps: number;
  stamps_required: number;
  lifetime_completed_visits: number;
  paper_migration_applied_at: Date | null;
  public_pass_token: string;
};

export type LoyaltySnapshot = {
  salonId: string;
  customerId: string;
  enabled: boolean;
  currentStamps: number;
  stampsRequired: number;
  lifetimeCompletedVisits: number;
  rewardAvailable: boolean;
  rewardAmountCents: number;
  attachedCents: number | null;
  paperMigrationAvailable: boolean;
  publicPassToken: string | null;
};

function isUnique(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "23505"
  );
}

async function loadConfig(tx: Db, salonId: string): Promise<ConfigRow> {
  await tx`
    INSERT INTO salon_loyalty_configs (salon_id)
    VALUES (${salonId})
    ON CONFLICT (salon_id) DO NOTHING
  `;
  const rows = await tx<ConfigRow[]>`
    SELECT enabled, stamps_required, reward_amount_cents, earn_stamp_on_redemption_visit, eligible_sources
    FROM salon_loyalty_configs
    WHERE salon_id = ${salonId}
    FOR UPDATE
  `;
  const row = rows[0];
  if (!row) throw new BookingError(500, "loyalty", "Treue-Einstellungen fehlen.");
  return row;
}

async function lockCard(tx: Db, salonId: string, customerId: string, stampsRequired: number): Promise<CardRow> {
  const id = `lcard_${crypto.randomUUID()}`;
  const token = randomBytes(32).toString("base64url");
  await tx`
    INSERT INTO loyalty_cards (
      id, salon_id, customer_id, stamps_required, public_pass_token
    ) VALUES (
      ${id}, ${salonId}, ${customerId}, ${stampsRequired}, ${token}
    )
    ON CONFLICT (salon_id, customer_id) DO NOTHING
  `;
  const rows = await tx<CardRow[]>`
    SELECT id, salon_id, customer_id, current_stamps, stamps_required,
           lifetime_completed_visits, paper_migration_applied_at, public_pass_token
    FROM loyalty_cards
    WHERE salon_id = ${salonId} AND customer_id = ${customerId}
    FOR UPDATE
  `;
  const card = rows[0];
  if (!card) throw new BookingError(500, "loyalty", "Treuekarte konnte nicht angelegt werden.");
  return card;
}

async function ledger(
  tx: Db,
  input: {
    salonId: string;
    customerId: string;
    cardId: string;
    appointmentId?: string | null;
    rewardId?: string | null;
    eventType: string;
    deltaStamps: number;
    berlinDate?: string | null;
    actorUserId?: string | null;
    note?: string | null;
    openDayKey?: string | null;
    id?: string;
  },
): Promise<string> {
  const id = input.id ?? `lled_${crypto.randomUUID()}`;
  await tx`
    INSERT INTO loyalty_ledger (
      id, salon_id, customer_id, card_id, appointment_id, reward_id, event_type,
      delta_stamps, berlin_visit_date, actor_user_id, note, open_day_key
    ) VALUES (
      ${id},
      ${input.salonId},
      ${input.customerId},
      ${input.cardId},
      ${input.appointmentId ?? null},
      ${input.rewardId ?? null},
      ${input.eventType},
      ${input.deltaStamps},
      ${input.berlinDate ?? null},
      ${input.actorUserId ?? null},
      ${input.note ?? null},
      ${input.openDayKey ?? null}
    )
  `;
  return id;
}

function eligible(config: ConfigRow, source: string): boolean {
  return config.eligible_sources.includes(canonicalLoyaltySource(source));
}

async function groupBlocksReward(tx: Db, bookingGroupId?: string | null): Promise<boolean> {
  if (!bookingGroupId) return false;
  const rows = await tx<{ guest_count: number }[]>`
    SELECT guest_count FROM booking_groups WHERE id = ${bookingGroupId}
  `;
  return (rows[0]?.guest_count ?? 0) >= 3;
}

export async function attachRewardOnCreate(
  tx: Db,
  input: {
    salonId: string;
    customerId: string;
    appointmentId: string;
    source: string;
    actorUserId: string;
    bookingGroupId?: string | null;
    higherPromo: boolean;
  },
): Promise<number | null> {
  const config = await loadConfig(tx, input.salonId);
  if (!config.enabled || input.higherPromo) return null;
  if (!eligible(config, input.source)) return null;
  if (await groupBlocksReward(tx, input.bookingGroupId)) return null;
  const card = await lockCard(tx, input.salonId, input.customerId, config.stamps_required);
  const rewards = await tx<{ id: string; amount_cents: number }[]>`
    SELECT id, amount_cents
    FROM loyalty_rewards
    WHERE card_id = ${card.id} AND status = 'AVAILABLE'
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE
  `;
  const reward = rewards[0];
  if (!reward) return null;
  await tx`
    UPDATE loyalty_rewards
    SET status = 'ATTACHED_TO_BOOKING', attached_appointment_id = ${input.appointmentId}
    WHERE id = ${reward.id}
  `;
  await ledger(tx, {
    salonId: input.salonId,
    customerId: input.customerId,
    cardId: card.id,
    appointmentId: input.appointmentId,
    rewardId: reward.id,
    eventType: "REWARD_ATTACHED",
    deltaStamps: 0,
    actorUserId: input.actorUserId,
  });
  return reward.amount_cents;
}

async function detachRewardFromAppointment(
  tx: Db,
  input: { appointmentId: string; actorUserId: string; salonId: string; customerId: string },
) {
  const rows = await tx<{ id: string; card_id: string; amount_cents: number }[]>`
    SELECT id, card_id, amount_cents
    FROM loyalty_rewards
    WHERE attached_appointment_id = ${input.appointmentId}
      AND status = 'ATTACHED_TO_BOOKING'
    FOR UPDATE
  `;
  for (const reward of rows) {
    await tx`
      UPDATE loyalty_rewards
      SET status = 'AVAILABLE', attached_appointment_id = NULL
      WHERE id = ${reward.id}
    `;
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: reward.card_id,
      appointmentId: input.appointmentId,
      rewardId: reward.id,
      eventType: "REWARD_DETACHED",
      deltaStamps: 0,
      actorUserId: input.actorUserId,
      note: "Termin storniert oder nicht erschienen",
    });
  }
}

async function voidUnredeemedReward(
  tx: Db,
  input: { rewardId: string; actorUserId: string; salonId: string; customerId: string; cardId: string },
) {
  const rows = await tx<{ id: string; status: string; attached_appointment_id: string | null }[]>`
    SELECT id, status, attached_appointment_id
    FROM loyalty_rewards
    WHERE id = ${input.rewardId}
    FOR UPDATE
  `;
  const reward = rows[0];
  if (!reward || reward.status === "VOIDED") return;
  if (reward.status === "REDEEMED") {
    throw new BookingError(
      409,
      "loyalty_redeemed",
      "Der durch diesen Besuch freigeschaltete 5,00 € Treue-Bonus wurde bereits eingelöst. Storno erfordert Inhaber-Korrektur.",
    );
  }
  if (reward.status === "ATTACHED_TO_BOOKING") {
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: input.cardId,
      appointmentId: reward.attached_appointment_id,
      rewardId: reward.id,
      eventType: "REWARD_DETACHED",
      deltaStamps: 0,
      actorUserId: input.actorUserId,
      note: "Bonus vom Folgetermin gelöst",
    });
  }
  await tx`
    UPDATE loyalty_rewards
    SET status = 'VOIDED', attached_appointment_id = NULL
    WHERE id = ${reward.id}
  `;
}

async function markSettled(tx: Db, appointmentId: string) {
  await tx`
    UPDATE appointments
    SET loyalty_settled_at = now()
    WHERE id = ${appointmentId} AND loyalty_settled_at IS NULL
  `;
}

async function settleCompletion(
  tx: Db,
  input: {
    appointmentId: string;
    salonId: string;
    customerId: string;
    source: string;
    startAt: Date;
    actorUserId: string;
  },
) {
  const settled = await tx<{ loyalty_settled_at: Date | null }[]>`
    SELECT loyalty_settled_at FROM appointments WHERE id = ${input.appointmentId}
  `;
  if (settled[0]?.loyalty_settled_at) return;
  const config = await loadConfig(tx, input.salonId);
  const visitDate = berlinVisitDate(input.startAt);
  if (!config.enabled || !input.customerId || !eligible(config, input.source)) {
    await markSettled(tx, input.appointmentId);
    return;
  }
  const card = await lockCard(tx, input.salonId, input.customerId, config.stamps_required);
  const attached = await tx<{ id: string; amount_cents: number }[]>`
    SELECT id, amount_cents
    FROM loyalty_rewards
    WHERE attached_appointment_id = ${input.appointmentId}
      AND status = 'ATTACHED_TO_BOOKING'
    FOR UPDATE
  `;
  if (attached[0]) {
    await tx`
      UPDATE loyalty_rewards
      SET status = 'REDEEMED',
          redeemed_appointment_id = ${input.appointmentId},
          redeemed_at = now(),
          attached_appointment_id = NULL
      WHERE id = ${attached[0].id}
    `;
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: card.id,
      appointmentId: input.appointmentId,
      rewardId: attached[0].id,
      eventType: "REWARD_REDEEMED",
      deltaStamps: 0,
      berlinDate: visitDate,
      actorUserId: input.actorUserId,
    });
    if (!config.earn_stamp_on_redemption_visit) {
      await tx`
        UPDATE loyalty_cards
        SET lifetime_completed_visits = lifetime_completed_visits + 1, updated_at = now()
        WHERE id = ${card.id}
      `;
      await markSettled(tx, input.appointmentId);
      return;
    }
  }

  const open = await tx<{ appointment_id: string }[]>`
    SELECT appointment_id FROM loyalty_daily_stamp_claims
    WHERE salon_id = ${input.salonId}
      AND customer_id = ${input.customerId}
      AND berlin_visit_date = ${visitDate}
    LIMIT 1
  `;
  if (open[0]) {
    await tx`
      UPDATE loyalty_cards
      SET lifetime_completed_visits = lifetime_completed_visits + 1, updated_at = now()
      WHERE id = ${card.id}
    `;
    await markSettled(tx, input.appointmentId);
    return;
  }

  const next = card.current_stamps + 1;
  const unlocks = next >= card.stamps_required;
  const stored = unlocks ? 0 : next;
  const rewardId = unlocks ? `lrew_${crypto.randomUUID()}` : null;
  await tx`SAVEPOINT loyalty_stamp`;
  try {
    if (rewardId) {
      await tx`
        INSERT INTO loyalty_rewards (id, salon_id, customer_id, card_id, amount_cents, status)
        VALUES (
          ${rewardId}, ${input.salonId}, ${input.customerId}, ${card.id},
          ${config.reward_amount_cents}, 'AVAILABLE'
        )
      `;
    }
    const ledgerId = await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: card.id,
      appointmentId: input.appointmentId,
      rewardId,
      eventType: "STAMP_EARNED",
      deltaStamps: 1,
      berlinDate: visitDate,
      actorUserId: input.actorUserId,
      openDayKey: visitDate,
    });
    await tx`
      INSERT INTO loyalty_daily_stamp_claims (
        salon_id, customer_id, berlin_visit_date, appointment_id, ledger_id
      ) VALUES (
        ${input.salonId}, ${input.customerId}, ${visitDate}, ${input.appointmentId}, ${ledgerId}
      )
    `;
    await tx`RELEASE SAVEPOINT loyalty_stamp`;
  } catch (error) {
    await tx`ROLLBACK TO SAVEPOINT loyalty_stamp`;
    if (!isUnique(error)) throw error;
    await tx`
      UPDATE loyalty_cards
      SET lifetime_completed_visits = lifetime_completed_visits + 1, updated_at = now()
      WHERE id = ${card.id}
    `;
    await markSettled(tx, input.appointmentId);
    return;
  }
  await tx`
    UPDATE loyalty_cards
    SET current_stamps = ${stored},
        lifetime_completed_visits = lifetime_completed_visits + 1,
        updated_at = now()
    WHERE id = ${card.id}
  `;
  if (rewardId) {
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: card.id,
      appointmentId: input.appointmentId,
      rewardId,
      eventType: "REWARD_UNLOCKED",
      deltaStamps: -card.stamps_required,
      berlinDate: visitDate,
      actorUserId: input.actorUserId,
    });
    await enqueueNotification(tx, {
      salonId: input.salonId,
      templateKey: "loyalty_reward_unlocked",
      idempotencyKey: `loyalty-reward:${rewardId}`,
      payload: {
        customerId: input.customerId,
        rewardId,
        amountCents: config.reward_amount_cents,
      },
    });
  }
  await markSettled(tx, input.appointmentId);
}

async function revertCompletion(
  tx: Db,
  input: {
    appointmentId: string;
    salonId: string;
    customerId: string;
    source: string;
    nextStatus: string;
    actorUserId: string;
  },
) {
  const config = await loadConfig(tx, input.salonId);
  const card = await lockCard(tx, input.salonId, input.customerId, config.stamps_required);
  const redeemed = await tx<{ id: string }[]>`
    SELECT id FROM loyalty_rewards
    WHERE redeemed_appointment_id = ${input.appointmentId} AND status = 'REDEEMED'
    FOR UPDATE
  `;
  if (redeemed[0]) {
    const restoreAttached = input.nextStatus !== "cancelled" && input.nextStatus !== "no_show";
    await tx`
      UPDATE loyalty_rewards
      SET status = ${restoreAttached ? "ATTACHED_TO_BOOKING" : "AVAILABLE"},
          attached_appointment_id = ${restoreAttached ? input.appointmentId : null},
          redeemed_appointment_id = NULL,
          redeemed_at = NULL
      WHERE id = ${redeemed[0].id}
    `;
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: card.id,
      appointmentId: input.appointmentId,
      rewardId: redeemed[0].id,
      eventType: restoreAttached ? "REWARD_ATTACHED" : "REWARD_DETACHED",
      deltaStamps: 0,
      actorUserId: input.actorUserId,
      note: "Abschluss zurückgenommen",
    });
  }

  const claims = await tx<{ ledger_id: string; created_at: Date; berlin_visit_date: string }[]>`
    SELECT ledger_id, created_at, berlin_visit_date::text AS berlin_visit_date
    FROM loyalty_daily_stamp_claims
    WHERE salon_id = ${input.salonId}
      AND customer_id = ${input.customerId}
      AND appointment_id = ${input.appointmentId}
    FOR UPDATE
  `;
  const claim = claims[0];
  const rewardRow = claim
    ? await tx<{ reward_id: string | null }[]>`
        SELECT reward_id FROM loyalty_ledger WHERE id = ${claim.ledger_id}
      `
    : [];
  const stamp = claim
    ? {
        id: claim.ledger_id,
        reward_id: rewardRow[0]?.reward_id ?? null,
        created_at: claim.created_at,
        berlin_visit_date: claim.berlin_visit_date,
      }
    : undefined;
  if (stamp) {
    const siblings = stamp.berlin_visit_date
      ? await tx<{ id: string }[]>`
          SELECT a.id
          FROM appointments a
          WHERE a.salon_id = ${input.salonId}
            AND a.customer_id = ${input.customerId}
            AND a.id <> ${input.appointmentId}
            AND a.status = 'completed'
            AND (a.start_at AT TIME ZONE 'Europe/Berlin')::date = ${stamp.berlin_visit_date}::date
          ORDER BY a.start_at ASC
          LIMIT 1
        `
      : [];
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: card.id,
      appointmentId: input.appointmentId,
      rewardId: stamp.reward_id,
      eventType: "STAMP_REVERSED",
      deltaStamps: -1,
      berlinDate: stamp.berlin_visit_date,
      actorUserId: input.actorUserId,
    });
    if (siblings[0]) {
      const anchoredId = await ledger(tx, {
        salonId: input.salonId,
        customerId: input.customerId,
        cardId: card.id,
        appointmentId: siblings[0].id,
        rewardId: stamp.reward_id,
        eventType: "STAMP_EARNED",
        deltaStamps: 1,
        berlinDate: stamp.berlin_visit_date,
        actorUserId: input.actorUserId,
        openDayKey: stamp.berlin_visit_date,
      });
      await tx`
        UPDATE loyalty_daily_stamp_claims
        SET appointment_id = ${siblings[0].id}, ledger_id = ${anchoredId}
        WHERE salon_id = ${input.salonId}
          AND customer_id = ${input.customerId}
          AND berlin_visit_date = ${stamp.berlin_visit_date}
      `;
    } else if (stamp.reward_id) {
      await tx`
        DELETE FROM loyalty_daily_stamp_claims
        WHERE appointment_id = ${input.appointmentId}
      `;
      await voidUnredeemedReward(tx, {
        rewardId: stamp.reward_id,
        actorUserId: input.actorUserId,
        salonId: input.salonId,
        customerId: input.customerId,
        cardId: card.id,
      });
      const later = await tx<{ appointment_id: string }[]>`
        SELECT appointment_id FROM loyalty_daily_stamp_claims
        WHERE salon_id = ${input.salonId}
          AND customer_id = ${input.customerId}
          AND created_at > ${stamp.created_at}
        LIMIT 1
      `;
      if (!later[0] && card.current_stamps === 0) {
        await tx`
          UPDATE loyalty_cards
          SET current_stamps = ${Math.max(0, card.stamps_required - 1)}, updated_at = now()
          WHERE id = ${card.id}
        `;
        await ledger(tx, {
          salonId: input.salonId,
          customerId: input.customerId,
          cardId: card.id,
          appointmentId: input.appointmentId,
          rewardId: stamp.reward_id,
          eventType: "OWNER_ADJUSTMENT",
          deltaStamps: card.stamps_required,
          berlinDate: stamp.berlin_visit_date,
          actorUserId: input.actorUserId,
          note: "Bonus zurückgenommen",
        });
      }
    } else {
      await tx`
        DELETE FROM loyalty_daily_stamp_claims
        WHERE appointment_id = ${input.appointmentId}
      `;
      await tx`
        UPDATE loyalty_cards
        SET current_stamps = GREATEST(0, current_stamps - 1), updated_at = now()
        WHERE id = ${card.id}
      `;
    }
  }
  if (eligible(config, input.source)) {
    await tx`
      UPDATE loyalty_cards
      SET lifetime_completed_visits = GREATEST(0, lifetime_completed_visits - 1), updated_at = now()
      WHERE id = ${card.id}
    `;
  }
  await tx`UPDATE appointments SET loyalty_settled_at = NULL WHERE id = ${input.appointmentId}`;
}

export async function syncLoyaltyForStatus(
  tx: Db,
  input: {
    appointmentId: string;
    salonId: string;
    customerId: string | null;
    source: string;
    startAt: Date;
    previousStatus: string;
    nextStatus: string;
    actorUserId: string;
  },
) {
  if (!input.customerId) return;
  if (input.previousStatus === "completed" && input.nextStatus !== "completed") {
    await revertCompletion(tx, {
      appointmentId: input.appointmentId,
      salonId: input.salonId,
      customerId: input.customerId,
      source: input.source,
      nextStatus: input.nextStatus,
      actorUserId: input.actorUserId,
    });
  }
  if (input.nextStatus === "cancelled" || input.nextStatus === "no_show") {
    await detachRewardFromAppointment(tx, {
      appointmentId: input.appointmentId,
      actorUserId: input.actorUserId,
      salonId: input.salonId,
      customerId: input.customerId,
    });
    return;
  }
  if (input.nextStatus === "completed" && input.previousStatus !== "completed") {
    await settleCompletion(tx, {
      appointmentId: input.appointmentId,
      salonId: input.salonId,
      customerId: input.customerId,
      source: input.source,
      startAt: input.startAt,
      actorUserId: input.actorUserId,
    });
  }
}

export async function migratePaperStamps(
  sql: Db,
  actorUserId: string,
  input: {
    salonId: string;
    customerId: string;
    stampCount: number;
    ownerOverride: boolean;
    reason?: string | null;
  },
) {
  if (!Number.isInteger(input.stampCount) || input.stampCount < 1 || input.stampCount > 4) {
    throw new BookingError(422, "stamps", "Papierstempel sind 1 bis 4.");
  }
  return sql.begin(async (tx) => {
    const config = await loadConfig(tx, input.salonId);
    if (input.stampCount >= config.stamps_required) {
      throw new BookingError(422, "stamps", "Papierstempel bleiben unter dem Treue-Bonus.");
    }
    const card = await lockCard(tx, input.salonId, input.customerId, config.stamps_required);
    const already = card.paper_migration_applied_at != null;
    if (already && !input.ownerOverride) {
      throw new BookingError(409, "migrated", "Die Papierkarte wurde bereits übertragen.");
    }
    if (already && !input.reason?.trim()) {
      throw new BookingError(422, "reason", "Eine Korrektur braucht eine Begründung.");
    }
    if (!already && card.current_stamps !== 0) {
      throw new BookingError(409, "stamps", "Die Karte hat bereits Stempel.");
    }
    await tx`
      UPDATE loyalty_cards
      SET current_stamps = ${input.stampCount},
          paper_migration_applied_at = COALESCE(paper_migration_applied_at, now()),
          updated_at = now()
      WHERE id = ${card.id}
    `;
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: card.id,
      eventType: already ? "OWNER_ADJUSTMENT" : "PAPER_CARD_MIGRATION",
      deltaStamps: input.stampCount - card.current_stamps,
      actorUserId,
      note: input.reason?.trim() || "Papierstempel übertragen",
    });
    await writeAudit(tx, {
      actorUserId,
      salonId: input.salonId,
      entityType: "loyalty_card",
      entityId: card.id,
      action: already ? "OWNER_LOYALTY_ADJUSTMENT" : "PAPER_CARD_MIGRATION",
      summary: { customerId: input.customerId, stampCount: input.stampCount, reason: input.reason ?? null },
    });
    return readLoyaltySnapshot(tx, input.salonId, input.customerId);
  });
}

export async function readLoyaltySnapshot(sql: Db, salonId: string, customerId: string): Promise<LoyaltySnapshot> {
  const configs = await sql<ConfigRow[]>`
    SELECT enabled, stamps_required, reward_amount_cents, earn_stamp_on_redemption_visit, eligible_sources
    FROM salon_loyalty_configs
    WHERE salon_id = ${salonId}
  `;
  const config = configs[0];
  const cards = await sql<CardRow[]>`
    SELECT id, salon_id, customer_id, current_stamps, stamps_required,
           lifetime_completed_visits, paper_migration_applied_at, public_pass_token
    FROM loyalty_cards
    WHERE salon_id = ${salonId} AND customer_id = ${customerId}
  `;
  const card = cards[0];
  const required = card?.stamps_required ?? config?.stamps_required ?? 5;
  const amount = config?.reward_amount_cents ?? 500;
  if (!card) {
    return {
      salonId,
      customerId,
      enabled: config?.enabled ?? true,
      currentStamps: 0,
      stampsRequired: required,
      lifetimeCompletedVisits: 0,
      rewardAvailable: false,
      rewardAmountCents: amount,
      attachedCents: null,
      paperMigrationAvailable: true,
      publicPassToken: null,
    };
  }
  const available = await sql<{ id: string }[]>`
    SELECT id FROM loyalty_rewards
    WHERE card_id = ${card.id} AND status = 'AVAILABLE'
    LIMIT 1
  `;
  const attached = await sql<{ amount_cents: number }[]>`
    SELECT amount_cents FROM loyalty_rewards
    WHERE card_id = ${card.id} AND status = 'ATTACHED_TO_BOOKING'
    ORDER BY created_at ASC
    LIMIT 1
  `;
  return {
    salonId,
    customerId,
    enabled: config?.enabled ?? true,
    currentStamps: card.current_stamps,
    stampsRequired: card.stamps_required,
    lifetimeCompletedVisits: card.lifetime_completed_visits,
    rewardAvailable: Boolean(available[0]),
    rewardAmountCents: amount,
    attachedCents: attached[0]?.amount_cents ?? null,
    paperMigrationAvailable: card.paper_migration_applied_at == null && card.current_stamps === 0,
    publicPassToken: card.public_pass_token,
  };
}

export async function setSalonLoyaltyEnabled(sql: Db, salonId: string, enabled: boolean) {
  await sql`
    INSERT INTO salon_loyalty_configs (salon_id, enabled)
    VALUES (${salonId}, ${enabled})
    ON CONFLICT (salon_id) DO UPDATE SET enabled = EXCLUDED.enabled
  `;
}

export async function readPublicPass(sql: Db, token: string) {
  const rows = await sql<{
    salon_id: string;
    salon_name: string;
    customer_name: string;
    current_stamps: number;
    stamps_required: number;
    reward_amount_cents: number;
    available: number;
  }[]>`
    SELECT c.salon_id, s.name AS salon_name, cu.display_name AS customer_name,
           c.current_stamps, c.stamps_required,
           COALESCE(cfg.reward_amount_cents, 500) AS reward_amount_cents,
           (
             SELECT count(*)::int FROM loyalty_rewards r
             WHERE r.card_id = c.id AND r.status = 'AVAILABLE'
           ) AS available
    FROM loyalty_cards c
    JOIN salons s ON s.id = c.salon_id
    JOIN customers cu ON cu.id = c.customer_id
    LEFT JOIN salon_loyalty_configs cfg ON cfg.salon_id = c.salon_id
    WHERE c.public_pass_token = ${token}
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    salonName: row.salon_name,
    customerName: row.customer_name,
    currentStamps: row.current_stamps,
    stampsRequired: row.stamps_required,
    rewardAmountCents: row.reward_amount_cents,
    rewardAvailable: row.available > 0,
  };
}

/** Historical Salonized visits update the counter only. They never mint a 5,00 € reward. */
export async function applyImportedVisitCount(
  sql: Db,
  actorUserId: string,
  input: { salonId: string; customerId: string; visitCount: number },
) {
  if (!Number.isInteger(input.visitCount) || input.visitCount < 1) return null;
  return sql.begin(async (tx) => {
    const config = await loadConfig(tx, input.salonId);
    const card = await lockCard(tx, input.salonId, input.customerId, config.stamps_required);
    const rewards = await tx<{ id: string }[]>`
      SELECT id FROM loyalty_rewards WHERE card_id = ${card.id} LIMIT 1
    `;
    if (rewards[0] || card.current_stamps > 0 || card.lifetime_completed_visits > 0) {
      return readLoyaltySnapshot(tx, input.salonId, input.customerId);
    }
    const remainder = input.visitCount % card.stamps_required;
    await tx`
      UPDATE loyalty_cards
      SET current_stamps = ${remainder},
          lifetime_completed_visits = ${input.visitCount},
          updated_at = now()
      WHERE id = ${card.id}
    `;
    await ledger(tx, {
      salonId: input.salonId,
      customerId: input.customerId,
      cardId: card.id,
      eventType: "OWNER_ADJUSTMENT",
      deltaStamps: remainder,
      actorUserId,
      note: "Salonized-Historie ohne Treue-Bonus",
    });
    await writeAudit(tx, {
      actorUserId,
      salonId: input.salonId,
      entityType: "loyalty_card",
      entityId: card.id,
      action: "SALONIZED_VISIT_COUNT",
      summary: { customerId: input.customerId, visitCount: input.visitCount, rewardsMinted: 0 },
    });
    return readLoyaltySnapshot(tx, input.salonId, input.customerId);
  });
}
