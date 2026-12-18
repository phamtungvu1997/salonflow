import { createSign } from "node:crypto";

import { WALLET_SANDBOX_STATUS } from "@/shared/mobile-contracts";

import { SANDBOX_GOOGLE_PRIVATE_KEY } from "./sandbox-key";
import { readWalletEnv } from "./status";

export type GoogleFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text: string }>;

function b64url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

export function signRs256(pem: string, payload: Record<string, unknown>): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const signature = createSign("RSA-SHA256").update(data).sign(pem);
  return `${data}.${signature.toString("base64url")}`;
}

export function googleSaveUrl(input: {
  objectId: string;
  salonName: string;
  customerName: string;
  stamps: number;
  required: number;
  rewardAvailable: boolean;
  env?: NodeJS.ProcessEnv;
}): { url: string; sandbox: boolean; status: string | null } {
  const env = readWalletEnv(input.env);
  const sandbox = !env.googleSaPrivateKey;
  const pem = sandbox ? SANDBOX_GOOGLE_PRIVATE_KEY : env.googleSaPrivateKey.replace(/\\n/g, "\n");
  const issuer = env.googleWalletIssuerId || "sandbox-issuer";
  const classId = `${issuer}.${env.googleWalletClassId}`;
  const objectId = `${issuer}.${input.objectId}`;
  const jwt = signRs256(pem, {
    iss: env.googleSaClientEmail || "sandbox@salonflow.local",
    aud: "google",
    typ: "savetowallet",
    iat: 1700000000,
    payload: {
      loyaltyObjects: [
        {
          id: objectId,
          classId,
          state: "ACTIVE",
          accountId: input.objectId,
          accountName: input.customerName,
          loyaltyPoints: {
            label: "Stempel",
            balance: { int: input.rewardAvailable ? input.required : input.stamps },
          },
          textModulesData: [
            {
              header: input.salonName,
              body: input.rewardAvailable ? "5,00 € Treue-Bonus" : `${input.stamps}/${input.required} Stempel`,
            },
          ],
        },
      ],
    },
  });
  return {
    url: `https://pay.google.com/gp/v/save/${jwt}`,
    sandbox,
    status: sandbox ? WALLET_SANDBOX_STATUS : null,
  };
}

/** 404 means the object was never saved. That is a successful skip. */
export async function patchGoogleLoyaltyObject(input: {
  objectId: string;
  env?: NodeJS.ProcessEnv;
  fetcher?: GoogleFetch;
}): Promise<"sandbox" | "updated" | "skipped"> {
  const env = readWalletEnv(input.env);
  if (!env.googleSaPrivateKey) {
    console.info(WALLET_SANDBOX_STATUS);
    return "sandbox";
  }
  const pem = env.googleSaPrivateKey.replace(/\\n/g, "\n");
  const now = Math.floor(Date.now() / 1000);
  const assertion = signRs256(pem, {
    iss: env.googleSaClientEmail,
    scope: "https://www.googleapis.com/auth/wallet_object.issuer",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  });
  const fetcher =
    input.fetcher ??
    (async (url, init) => {
      const response = await fetch(url, init);
      return { status: response.status, text: await response.text() };
    });
  const tokenResponse = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
  });
  if (tokenResponse.status === 404) return "skipped";
  let accessToken = "";
  try {
    const parsed = JSON.parse(tokenResponse.text) as { access_token?: string };
    accessToken = parsed.access_token ?? "";
  } catch (error) {
    console.info(WALLET_SANDBOX_STATUS, error instanceof Error ? error.message : "token");
    return "sandbox";
  }
  if (!accessToken) {
    console.info(WALLET_SANDBOX_STATUS);
    return "sandbox";
  }
  const issuer = env.googleWalletIssuerId || "sandbox-issuer";
  const objectId = `${issuer}.${input.objectId}`;
  const patched = await fetcher(
    `https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${encodeURIComponent(objectId)}`,
    {
      method: "PATCH",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ notifyPreference: "NOTIFY_ON_UPDATE" }),
    },
  );
  if (patched.status === 404) return "skipped";
  if (patched.status >= 400) {
    console.info(WALLET_SANDBOX_STATUS);
    return "sandbox";
  }
  return "updated";
}
