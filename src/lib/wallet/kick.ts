import { AsyncLocalStorage } from "node:async_hooks";

import { WALLET_SANDBOX_STATUS } from "@/shared/mobile-contracts";

const pendingCards = new AsyncLocalStorage<Set<string>>();

export function noteWalletCard(cardId: string) {
  pendingCards.getStore()?.add(cardId);
}

/** Runs work, then pushes wallet updates only after the returned promise resolves. */
export async function runWithWalletKick<T>(work: () => Promise<T>): Promise<T> {
  const cards = new Set<string>();
  const result = await pendingCards.run(cards, work);
  if (cards.size === 0) return result;
  try {
    const { deliverWalletPushes } = await import("./deliver");
    await deliverWalletPushes([...cards]);
  } catch (error) {
    console.info(WALLET_SANDBOX_STATUS, error instanceof Error ? error.message : "kick");
  }
  return result;
}
