import type { Db } from "./db";

export async function writeAudit(
  tx: Db,
  entry: {
    actorUserId?: string | null;
    salonId?: string | null;
    entityType: string;
    entityId?: string | null;
    action: string;
    summary?: unknown;
  },
) {
  await tx`
    INSERT INTO audit_logs (id, actor_user_id, salon_id, entity_type, entity_id, action, summary)
    VALUES (
      ${`auditlog_${crypto.randomUUID()}`},
      ${entry.actorUserId ?? null},
      ${entry.salonId ?? null},
      ${entry.entityType},
      ${entry.entityId ?? null},
      ${entry.action},
      ${JSON.stringify(entry.summary ?? {})}
    )
  `;
}
