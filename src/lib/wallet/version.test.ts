import { describe, expect, it } from "vitest";

import type { Db } from "@/server/db";
import { bumpWalletVersionAndEnqueuePushTx, enqueueWalletSyncTx, walletSyncKey } from "@/server/loyalty";

function memoryTx() {
  let seq = 1;
  const keys: string[] = [];
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join(" ");
    if (text.includes("nextval")) {
      seq += 1;
      return [{ wallet_pass_version: seq, salon_id: "salon_jeannie" }];
    }
    if (text.includes("notification_outbox")) {
      const key = values.find((value) => typeof value === "string" && value.startsWith("wallet-sync:"));
      if (typeof key === "string" && !keys.includes(key)) keys.push(key);
      return [];
    }
    return [];
  };
  return { fn: fn as unknown as Db, keys };
}

describe("wallet version bump", () => {
  it("enqueues one outbox row per version and ignores a replay of the same key", async () => {
    const mem = memoryTx();
    const version = await bumpWalletVersionAndEnqueuePushTx(mem.fn, "lcard_a");
    await enqueueWalletSyncTx(mem.fn, { salonId: "salon_jeannie", cardId: "lcard_a", version });
    expect(mem.keys).toEqual([walletSyncKey("lcard_a", version)]);
    const next = await bumpWalletVersionAndEnqueuePushTx(mem.fn, "lcard_a");
    expect(next).toBe(version + 1);
    expect(mem.keys).toEqual([walletSyncKey("lcard_a", version), walletSyncKey("lcard_a", next)]);
  });
});
