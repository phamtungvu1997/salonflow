import type { Db } from "./db";
import { writeAudit } from "./audit";
import { hashPassword, verifyPassword } from "./password";
import { BookingError } from "./time";

export const PIN_ATTEMPT_LIMIT = 5;

export function isFourDigitPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export async function setUserPin(sql: Db, actorUserId: string, pin: string) {
  if (!isFourDigitPin(pin)) {
    throw new BookingError(422, "pin", "Die PIN hat vier Ziffern.");
  }
  await sql`
    UPDATE users
    SET pin_hash = ${hashPassword(pin)},
        pin_failed_attempts = 0,
        pin_locked_until = NULL
    WHERE id = ${actorUserId}
  `;
  await writeAudit(sql, {
    actorUserId,
    entityType: "user",
    entityId: actorUserId,
    action: "PIN_SET",
    summary: {},
  });
}

export async function loginWithPin(sql: Db, email: string, pin: string) {
  if (!isFourDigitPin(pin)) {
    throw new BookingError(422, "pin", "Die PIN hat vier Ziffern.");
  }
  const users = await sql<{
    id: string;
    pin_hash: string | null;
    pin_failed_attempts: number;
    synthetic: boolean;
  }[]>`
    SELECT id, pin_hash, pin_failed_attempts, synthetic
    FROM users
    WHERE email = ${email} AND status = 'active'
  `;
  const user = users[0];
  if (!user?.pin_hash) {
    throw new BookingError(401, "pin", "Für dieses Konto ist keine PIN eingerichtet.");
  }
  if (user.pin_failed_attempts >= PIN_ATTEMPT_LIMIT) {
    throw new BookingError(401, "pin_locked", "Bitte mit dem vollständigen Passwort anmelden.");
  }
  if (!verifyPassword(pin, user.pin_hash)) {
    const next = user.pin_failed_attempts + 1;
    await sql`
      UPDATE users
      SET pin_failed_attempts = ${next},
          pin_locked_until = ${next >= PIN_ATTEMPT_LIMIT ? new Date(Date.now() + 24 * 60 * 60 * 1000) : null}
      WHERE id = ${user.id}
    `;
    await writeAudit(sql, {
      actorUserId: user.id,
      entityType: "user",
      entityId: user.id,
      action: "PIN_FAILED",
      summary: { attempts: next },
    });
    if (next >= PIN_ATTEMPT_LIMIT) {
      throw new BookingError(401, "pin_locked", "Bitte mit dem vollständigen Passwort anmelden.");
    }
    throw new BookingError(401, "pin", "PIN ist falsch.");
  }
  await sql`
    UPDATE users
    SET pin_failed_attempts = 0, pin_locked_until = NULL
    WHERE id = ${user.id}
  `;
  await writeAudit(sql, {
    actorUserId: user.id,
    entityType: "user",
    entityId: user.id,
    action: "PIN_LOGIN",
    summary: {},
  });
  return user;
}
