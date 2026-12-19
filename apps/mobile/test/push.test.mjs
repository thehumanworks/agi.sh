import assert from "node:assert/strict";
import { test } from "node:test";
import { testPush } from "../src/push.ts";
import { fixture } from "./fixture.mjs";

test("do not prompt or collect a token before an authenticated, configured server is ready", async () => {
  assert.equal(await testPush({}, async () => null), null);
  assert.match(await testPush({}, async () => new Response(null, { status: 503 })), /configured/);
  await assert.rejects(
    testPush({}, async () => new Response()),
    /unavailable/,
  );
});

test("denied or quiet-only notification permission stops before device registration", async () => {
  for (const granted of [false, true]) {
    const phone = {
      requestPermissionsAsync: async () => ({ granted, ios: { allowsDisplayOnLockScreen: false } }),
    };
    const notice = await testPush(phone, async () => new Response(null, { status: 204 }));
    assert.match(notice, /Settings/);
  }
});

test("a single tap sends only a native token, using the refreshed grant and no cookies", async () => {
  const { client, device, expire, calls } = fixture();
  const raw = device.fetch;
  const token = "ff".repeat(32);
  const steps = [];
  device.fetch = async (url, init) => {
    if (url !== "https://agi.thehuman.sh/api/demo/push") return raw(url, init);
    const session = JSON.parse(await device.read());
    assert.ok(init.headers.Authorization === `Bearer ${session.access}`);
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    if (!init.method) {
      steps.push("ready");
      return new Response(null, { status: 204 });
    }
    steps.push("send");
    assert.equal(init.method, "POST");
    assert.equal(init.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(init.body), { token });
    return Response.json({ id: crypto.randomUUID(), delayMs: 12000 }, { status: 202 });
  };
  const phone = {
    async requestPermissionsAsync(request) {
      steps.push("ask");
      assert.deepEqual(request.ios, { allowAlert: true, allowSound: true, allowBadge: false });
      return { granted: true, ios: { allowsDisplayOnLockScreen: true } };
    },
    async getDevicePushTokenAsync() {
      steps.push("get token");
      expire();
      return { type: "ios", data: token };
    },
  };
  assert.equal(await testPush(phone, client.push), null);
  await client.signIn();
  const notice = await testPush(phone, client.push);
  assert.match(notice, /12 seconds/);
  assert.ok(!notice.includes(token));
  assert.deepEqual(steps, ["ready", "ask", "get token", "send"]);
  assert.equal(calls.filter((name) => name === "refresh_token").length, 1);
  assert.ok(!(await device.read()).includes(token));
});
