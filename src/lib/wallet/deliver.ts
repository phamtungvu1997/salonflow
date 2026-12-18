import { WALLET_SANDBOX_STATUS } from "@/shared/mobile-contracts";

import { apnsHost, createNodeApnsClient, pruneRegistrationOnGone, pushWalletBackground, signApnsJwt } from "./apns";
import { patchGoogleLoyaltyObject } from "./google-wallet";
import { deleteRegistrationById, registrationsForCards } from "./registrations";
import { readWalletEnv } from "./status";

export async function deliverWalletPushes(cardIds: string[]): Promise<void> {
  try {
    const { getSql } = await import("@/server/db");
    const { markGoogleWalletSynced } = await import("@/server/loyalty");
    const sql = getSql();
    const env = readWalletEnv();
    const rows = await registrationsForCards(sql, cardIds);
    if (env.appleApnsKeyP8 && env.appleApnsKeyId && env.appleTeamIdentifier !== "SANDBOX") {
      const jwt = signApnsJwt(env.appleApnsKeyP8.replace(/\\n/g, "\n"), env.appleApnsKeyId, env.appleTeamIdentifier);
      const client = createNodeApnsClient(apnsHost());
      for (const row of rows) {
        try {
          const status = await pushWalletBackground({
            deviceToken: row.push_token,
            topic: row.pass_type_identifier,
            jwt,
            client,
          });
          await pruneRegistrationOnGone(status, row.id, (id) => deleteRegistrationById(sql, id));
        } catch (error) {
          console.info(WALLET_SANDBOX_STATUS, error instanceof Error ? error.message : "apns");
        }
      }
    } else {
      console.info(WALLET_SANDBOX_STATUS);
    }
    for (const cardId of cardIds) {
      const version = rows.find((row) => row.card_id === cardId)?.wallet_pass_version ?? 0;
      const outcome = await patchGoogleLoyaltyObject({ objectId: cardId });
      if (outcome === "updated" || outcome === "sandbox") {
        await markGoogleWalletSynced(sql, cardId, version);
      }
    }
  } catch (error) {
    console.info(WALLET_SANDBOX_STATUS, error instanceof Error ? error.message : "deliver");
  }
}
