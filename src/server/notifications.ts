import type { Db } from "./db";

export async function enqueueNotification(
  tx: Db,
  input: {
    salonId: string;
    templateKey: string;
    recipient?: string | null;
    payload?: unknown;
    idempotencyKey: string;
  },
) {
  const status = process.env.ENABLE_LIVE_NOTIFICATIONS === "true" ? "planned" : "simulated";
  await tx`
    INSERT INTO notification_outbox (
      id, salon_id, channel, template_key, recipient, payload, status, idempotency_key
    ) VALUES (
      ${`ntf_${crypto.randomUUID()}`},
      ${input.salonId},
      ${"email"},
      ${input.templateKey},
      ${input.recipient ?? null},
      ${JSON.stringify(input.payload ?? {})},
      ${status},
      ${input.idempotencyKey}
    )
    ON CONFLICT (idempotency_key) DO NOTHING
  `;
}
