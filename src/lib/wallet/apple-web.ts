import { BookingError } from "@/server/time";
import type { Db } from "@/server/db";

import { applePassAuthorized } from "./auth";
import { buildLoyaltyPkpass, type LoyaltyPassModel } from "./apple-pass";
import { listAppleSerials, registerAppleDevice, unregisterAppleDevice } from "./registrations";
import { readWalletEnv } from "./status";

type CardRow = {
  id: string;
  apple_auth_token: string;
  wallet_pass_version: number;
  public_pass_token: string;
  updated_at: Date;
  salon_name: string;
  customer_name: string;
  current_stamps: number;
  stamps_required: number;
  reward_amount_cents: number;
  available: number;
};

async function loadCard(sql: Db, serialNumber: string): Promise<CardRow | null> {
  const rows = await sql<CardRow[]>`
    SELECT c.id, c.apple_auth_token, c.wallet_pass_version, c.public_pass_token, c.updated_at,
           s.name AS salon_name, cu.display_name AS customer_name,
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
    WHERE c.id = ${serialNumber}
  `;
  return rows[0] ?? null;
}

function modelFromCard(card: CardRow): LoyaltyPassModel {
  const env = readWalletEnv();
  return {
    serialNumber: card.id,
    authenticationToken: card.apple_auth_token,
    publicToken: card.public_pass_token,
    salonName: card.salon_name,
    customerName: card.customer_name,
    currentStamps: card.current_stamps,
    stampsRequired: card.stamps_required,
    rewardAvailable: card.available > 0,
    rewardAmountCents: card.reward_amount_cents,
    webServiceURL: `${env.publicAppUrl.replace(/\/$/, "")}/api/wallet/apple`,
    passTypeIdentifier: env.applePassTypeIdentifier,
    teamIdentifier: env.appleTeamIdentifier,
  };
}

async function authorizedCard(sql: Db, request: Request, serialNumber: string) {
  const card = await loadCard(sql, serialNumber);
  if (!card || !applePassAuthorized(request.headers.get("authorization"), card.apple_auth_token)) {
    throw new BookingError(401, "wallet_auth", "Wallet-Anmeldung ungültig.");
  }
  return card;
}

export async function postAppleRegistration(
  sql: Db,
  request: Request,
  input: { deviceLibraryIdentifier: string; passTypeIdentifier: string; serialNumber: string },
) {
  await authorizedCard(sql, request, input.serialNumber);
  const body = (await request.json()) as { pushToken?: string };
  if (!body.pushToken) throw new BookingError(422, "push_token", "Push-Token fehlt.");
  const status = await registerAppleDevice(sql, { ...input, pushToken: body.pushToken });
  return new Response(null, { status });
}

export async function deleteAppleRegistration(
  sql: Db,
  request: Request,
  input: { deviceLibraryIdentifier: string; passTypeIdentifier: string; serialNumber: string },
) {
  await authorizedCard(sql, request, input.serialNumber);
  await unregisterAppleDevice(sql, input);
  return new Response(null, { status: 200 });
}

export async function getAppleSerials(
  sql: Db,
  input: { deviceLibraryIdentifier: string; passTypeIdentifier: string; passesUpdatedSince: string | null },
) {
  const result = await listAppleSerials(sql, input);
  if (result.status === 204) return new Response(null, { status: 204 });
  return Response.json({ lastUpdated: result.lastUpdated, serialNumbers: result.serialNumbers });
}

export async function getApplePass(sql: Db, request: Request, serialNumber: string) {
  const card = await authorizedCard(sql, request, serialNumber);
  const modifiedSince = request.headers.get("if-modified-since");
  if (modifiedSince) {
    const since = new Date(modifiedSince);
    if (!Number.isNaN(since.getTime()) && card.updated_at.getTime() <= since.getTime()) {
      return new Response(null, { status: 304 });
    }
  }
  const pass = await buildLoyaltyPkpass(modelFromCard(card));
  return new Response(new Uint8Array(pass.bytes), {
    status: 200,
    headers: {
      "content-type": "application/vnd.apple.pkpass",
      "last-modified": card.updated_at.toUTCString(),
    },
  });
}

export async function postAppleLog(request: Request) {
  const body = await request.text();
  console.info("wallet-log", body.slice(0, 500));
  return new Response(null, { status: 200 });
}

export async function downloadPublicPass(sql: Db, token: string) {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM loyalty_cards WHERE public_pass_token = ${token} LIMIT 1
  `;
  const card = rows[0] ? await loadCard(sql, rows[0].id) : null;
  if (!card) throw new BookingError(404, "pass", "Diese Treuekarte gibt es nicht.");
  const pass = await buildLoyaltyPkpass(modelFromCard(card));
  return new Response(new Uint8Array(pass.bytes), {
    headers: {
      "content-type": "application/vnd.apple.pkpass",
      "content-disposition": `attachment; filename="treuekarte.pkpass"`,
      "cache-control": "no-store",
    },
  });
}
