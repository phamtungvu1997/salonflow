import type { Db } from "@/server/db";

import { serialsUpdatedSince, type PassSerialRow } from "./serials";

function isUnique(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

export async function registerAppleDevice(
  sql: Db,
  input: {
    deviceLibraryIdentifier: string;
    passTypeIdentifier: string;
    serialNumber: string;
    pushToken: string;
  },
): Promise<201 | 200> {
  const id = `awr_${crypto.randomUUID()}`;
  try {
    await sql`
      INSERT INTO apple_wallet_registrations (
        id, device_library_identifier, push_token, pass_type_identifier, card_id
      ) VALUES (
        ${id},
        ${input.deviceLibraryIdentifier},
        ${input.pushToken},
        ${input.passTypeIdentifier},
        ${input.serialNumber}
      )
    `;
    return 201;
  } catch (error) {
    if (!isUnique(error)) throw error;
    await sql`
      UPDATE apple_wallet_registrations
      SET push_token = ${input.pushToken}
      WHERE device_library_identifier = ${input.deviceLibraryIdentifier}
        AND pass_type_identifier = ${input.passTypeIdentifier}
        AND card_id = ${input.serialNumber}
    `;
    return 200;
  }
}

export async function unregisterAppleDevice(
  sql: Db,
  input: { deviceLibraryIdentifier: string; passTypeIdentifier: string; serialNumber: string },
) {
  await sql`
    DELETE FROM apple_wallet_registrations
    WHERE device_library_identifier = ${input.deviceLibraryIdentifier}
      AND pass_type_identifier = ${input.passTypeIdentifier}
      AND card_id = ${input.serialNumber}
  `;
}

export async function listAppleSerials(
  sql: Db,
  input: { deviceLibraryIdentifier: string; passTypeIdentifier: string; passesUpdatedSince: string | null },
) {
  const rows = await sql<PassSerialRow[]>`
    SELECT c.id AS "serialNumber", c.wallet_pass_version AS version
    FROM apple_wallet_registrations r
    JOIN loyalty_cards c ON c.id = r.card_id
    WHERE r.device_library_identifier = ${input.deviceLibraryIdentifier}
      AND r.pass_type_identifier = ${input.passTypeIdentifier}
  `;
  return serialsUpdatedSince(rows, input.passesUpdatedSince);
}

export async function deleteRegistrationById(sql: Db, id: string) {
  await sql`DELETE FROM apple_wallet_registrations WHERE id = ${id}`;
}

export async function registrationsForCards(sql: Db, cardIds: string[]) {
  if (cardIds.length === 0) return [];
  return sql<{
    id: string;
    push_token: string;
    pass_type_identifier: string;
    card_id: string;
    wallet_pass_version: number;
  }[]>`
    SELECT r.id, r.push_token, r.pass_type_identifier, r.card_id, c.wallet_pass_version
    FROM apple_wallet_registrations r
    JOIN loyalty_cards c ON c.id = r.card_id
    WHERE r.card_id = ANY(${cardIds})
  `;
}
