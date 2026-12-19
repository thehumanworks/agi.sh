import assert from "node:assert/strict";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { decodeJwt, decodeProtectedHeader, exportPKCS8, generateKeyPair } from "jose";
import { test } from "vitest";
import "../../../packages/core/test/setup.ts";
import { createPush } from "../push.mjs";

const { privateKey } = await generateKeyPair("ES256", { extractable: true });
const pem = await exportPKCS8(privateKey);

function checkRotation(frozen) {
  return hegel.testAsync(async (tc) => {
    const env = { APNS_PRIVATE_KEY: pem, APNS_KEY_ID: "first", APNS_TEAM_ID: "fixture" };
    let seconds = 0;
    let bearer;
    let previous;
    const push = createPush({
      now: () => (frozen ? 0 : seconds * 1000),
      pause: async () => {},
      log: () => {},
      async send(_, init) {
        bearer = init.headers.authorization.split(" ")[1];
        return new Response();
      },
    });
    const machine = {
      rules: {
        advance(tc) {
          seconds += tc.draw(gs.integers({ minValue: 1, maxValue: 3600 }));
        },
        rotateKey() {
          env.APNS_KEY_ID = env.APNS_KEY_ID === "first" ? "second" : "first";
        },
        advanceToLimit() {
          seconds += 2700;
        },
      },
      invariants: {
        "cache only a current provider token for this key": {
          alwaysCheck: true,
          async check() {
            const request = new Request("https://agi.thehuman.sh/api/demo/push", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token: "ef".repeat(32) }),
            });
            let sent;
            const reply = await push(request, env, {
              waitUntil: (job) => {
                sent = job;
              },
            });
            assert.equal(reply.status, 202);
            await sent;
            const { kid } = decodeProtectedHeader(bearer);
            const { iat } = decodeJwt(bearer);
            assert.equal(kid, env.APNS_KEY_ID);
            assert.ok(iat <= seconds && seconds - iat < 2700, "stale provider token");
            if (kid === previous?.kid && seconds - previous.iat < 2700) {
              assert.ok(previous.bearer === bearer, "unnecessary provider token update");
            }
            previous = { bearer, kid, iat };
          },
        },
      },
    };
    await hegel.stateful.runAsync(tc, machine, {}, { stepCount: 10 });
  });
}

test("APNs reuses its provider token until rotation", () => checkRotation(false), 180_000);
test("APNs detects a stale provider token on a frozen clock", async () => {
  await assert.rejects(checkRotation(true), /stale provider token/);
});
