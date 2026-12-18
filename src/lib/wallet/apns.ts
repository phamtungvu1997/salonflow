import { createSign } from "node:crypto";

import { readWalletEnv } from "./status";

export type ApnsHeaderValue = string | number | readonly string[] | undefined;

export type ApnsClient = {
  request(headers: Record<string, string>, body: string): Promise<{ status: number }>;
};

export function signApnsJwt(pem: string, keyId: string, teamId: string, issuedAt = Math.floor(Date.now() / 1000)): string {
  const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iss: teamId, iat: issuedAt })).toString("base64url");
  const data = `${header}.${payload}`;
  const signature = createSign("SHA256").update(data).sign({ key: pem, dsaEncoding: "ieee-p1363" });
  return `${data}.${signature.toString("base64url")}`;
}

export function createNodeApnsClient(host: string): ApnsClient {
  return {
    async request(headers, body) {
      const http2 = await import("node:http2");
      return new Promise((resolve, reject) => {
        const client = http2.connect(host);
        const fail = (error: Error) => {
          client.close();
          reject(error);
        };
        client.once("error", fail);
        const req = client.request(headers);
        req.once("error", fail);
        req.once("response", (responseHeaders) => {
          const status = Number(responseHeaders[":status"] ?? 0);
          req.resume();
          req.once("end", () => {
            client.close();
            resolve({ status });
          });
        });
        req.end(body);
      });
    },
  };
}

export async function pushWalletBackground(input: {
  deviceToken: string;
  topic: string;
  jwt: string;
  client: ApnsClient;
}): Promise<number> {
  const response = await input.client.request(
    {
      ":method": "POST",
      ":path": `/3/device/${input.deviceToken}`,
      authorization: `bearer ${input.jwt}`,
      "apns-topic": input.topic,
      "apns-push-type": "background",
      "apns-priority": "5",
    },
    "{}",
  );
  return response.status;
}

export async function pruneRegistrationOnGone(
  status: number,
  registrationId: string,
  remove: (id: string) => Promise<void>,
) {
  if (status === 410) await remove(registrationId);
}

export function apnsHost(env: NodeJS.ProcessEnv = process.env): string {
  return readWalletEnv(env).appleApnsSandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
}
