import { describe, expect, it } from "vitest";

import { pruneRegistrationOnGone, pushWalletBackground, type ApnsClient } from "./apns";

describe("wallet APNs", () => {
  it("sends an empty background payload and prunes the device on 410", async () => {
    let body = "";
    let topic = "";
    const client: ApnsClient = {
      async request(headers, sent) {
        body = sent;
        topic = headers["apns-topic"] ?? "";
        expect(headers["apns-push-type"]).toBe("background");
        expect(headers[":path"]).toBe("/3/device/device-token");
        return { status: 410 };
      },
    };
    const removed: string[] = [];
    const status = await pushWalletBackground({
      deviceToken: "device-token",
      topic: "pass.de.jeannie.salonflow",
      jwt: "header.payload.sig",
      client,
    });
    await pruneRegistrationOnGone(status, "awr_gone", async (id) => {
      removed.push(id);
    });
    expect(body).toBe("{}");
    expect(topic).toBe("pass.de.jeannie.salonflow");
    expect(removed).toEqual(["awr_gone"]);
  });

  it("keeps the registration when Apple accepts the push", async () => {
    const client: ApnsClient = {
      async request() {
        return { status: 200 };
      },
    };
    const removed: string[] = [];
    const status = await pushWalletBackground({
      deviceToken: "device-token",
      topic: "pass.de.jeannie.salonflow",
      jwt: "header.payload.sig",
      client,
    });
    await pruneRegistrationOnGone(status, "awr_ok", async (id) => {
      removed.push(id);
    });
    expect(status).toBe(200);
    expect(removed).toEqual([]);
  });
});
