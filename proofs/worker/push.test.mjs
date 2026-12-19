import assert from "node:assert/strict";
import { test } from "node:test";
import { exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import { createPush } from "./push.mjs";
import worker from "./worker.mjs";

const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
const env = {
  APNS_KEY_ID: "fixture",
  APNS_TEAM_ID: "test-team",
  APNS_PRIVATE_KEY: await exportPKCS8(privateKey),
};
const token = "ab".repeat(32);

function request(body, type = "application/json") {
  return new Request("https://agi.thehuman.sh/api/demo/push", {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": type },
    body: JSON.stringify(body),
  });
}

test("only an authenticated owner can check or request push", async () => {
  for (const req of [request(), request({ token })]) {
    assert.equal((await worker.fetch(req, env)).status, 401);
  }
});

test("unconfigured, malformed or redirected push targets do not schedule delivery", async () => {
  const push = createPush();
  for (const config of [{}, { ...env, APNS_PRIVATE_KEY: "invalid" }]) {
    assert.equal((await push(request(), config)).status, 503);
    assert.equal((await push(request({ token }), config)).status, 503);
  }
  assert.equal((await push(request(), env)).status, 204);
  assert.equal((await push(request({ token }, "text/plain"), env)).status, 415);
  for (const body of [
    null,
    {},
    { token: "" },
    { token: "001" },
    { token: "ab/../" },
    { token, url: "https://example.invalid" },
  ]) {
    assert.equal((await push(request(body), env)).status, 400);
  }
});

test("the one-shot alert uses only Apple's sandbox and reports status, never the token", async () => {
  let now = Date.UTC(2026, 11, 19);
  let status = 200;
  const sent = [];
  const logged = [];
  const push = createPush({
    now: () => now,
    pause: async (ms) => {
      assert.equal(ms, 12_000);
      now += ms;
    },
    async send(url, init) {
      sent.push({ url, init, at: now });
      now += 125;
      if (!status) throw new Error(url);
      return new Response(token, { status });
    },
    log: (entry) => logged.push(entry),
  });
  for (status of [200, 403, 410, 429, 503, 302, 0]) {
    const pending = [];
    const start = now;
    const response = await push(request({ token }), env, { waitUntil: (job) => pending.push(job) });
    assert.equal(response.status, 202);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const { id, delayMs } = await response.json();
    assert.equal(delayMs, 12_000);
    assert.equal(pending.length, 1);
    await pending[0];
    const { url, init, at } = sent.at(-1);
    assert.equal(url, `https://api.sandbox.push.apple.com/3/device/${token}`);
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers["apns-id"], id);
    assert.equal(init.headers["apns-topic"], "sh.thehuman.agi");
    assert.equal(init.headers["apns-push-type"], "alert");
    assert.equal(init.headers["apns-priority"], "10");
    assert.equal(init.headers["apns-expiration"], "0");
    const sentAt = new Date(start + delayMs).toISOString();
    assert.equal(new Date(at).toISOString(), sentAt);
    assert.deepEqual(JSON.parse(init.body), {
      aps: {
        alert: { title: "agi.sh test", body: `Sent at ${sentAt.slice(11, 23)} UTC.` },
        sound: "default",
      },
    });
    const [scheme, jwt] = init.headers.authorization.split(" ");
    assert.equal(scheme, "bearer");
    const { protectedHeader, payload } = await jwtVerify(jwt, publicKey, { algorithms: ["ES256"] });
    assert.deepEqual(protectedHeader, { alg: "ES256", kid: env.APNS_KEY_ID });
    assert.equal(payload.iss, env.APNS_TEAM_ID);
    assert.ok(at / 1000 - payload.iat < 3600);
    assert.deepEqual(logged.at(-1), { event: "demo.push", id, sentAt, status, elapsedMs: 125 });
  }
  assert.equal(logged.length, 7);
  assert.equal(sent.length, 7);
  assert.ok(
    sent.every(({ init }) => init.headers.authorization === sent[0].init.headers.authorization),
  );
});
