import assert from "node:assert/strict";
import { test } from "node:test";
import { createAccess } from "../src/access.ts";
import { email, fixture } from "./fixture.mjs";

test("a fresh sign-in after a non-rotating renewal gets its own grant", async () => {
  const { client, device, expire, options } = fixture();
  assert.equal(await client.signIn(), email);
  const first = JSON.parse(await device.read()).refresh;
  options.rotate = false;
  expire();
  assert.equal(await client.check(), email);
  assert.equal(JSON.parse(await device.read()).refresh, first);
  assert.equal(await client.signIn(), email);
  assert.notEqual(JSON.parse(await device.read()).refresh, first);
});

test("a private callback opens once, persists across launches and renews without a browser", async () => {
  const { device, client, expire, calls, options } = fixture();
  assert.equal(await client.check(), null);
  assert.equal(await client.signIn(), email);
  assert.deepEqual(calls, ["register", "browser", "authorization_code", "whoami"]);
  const stored = JSON.parse(await device.read());
  assert.deepEqual(Object.keys(stored).sort(), ["access", "clientId", "expiresAt", "refresh"]);
  const relaunched = createAccess(device);
  assert.equal(await relaunched.check(), email);
  expire();
  const checks = await Promise.all([relaunched.check(), relaunched.check()]);
  assert.deepEqual(checks, [email, email]);
  assert.equal(calls.filter((name) => name === "refresh_token").length, 1);
  assert.notEqual(JSON.parse(await device.read()).refresh, stored.refresh);
  options.rotate = false;
  expire();
  assert.equal(await relaunched.check(), email);
  expire();
  assert.equal(await relaunched.check(), email);
  assert.equal(calls.filter((name) => name === "browser").length, 1);
  assert.deepEqual(await relaunched.signOut(), { revoked: true, unauthorized: true });
  assert.deepEqual(calls.slice(-3), ["revoke", "revoke", "anonymous"]);
  assert.equal(await device.read(), null);
  assert.equal(await relaunched.check(), null);
});

test("cancelling or returning an unexpected callback never exchanges a code", async () => {
  const { client, options, device, calls } = fixture();
  options.cancel = true;
  assert.equal(await client.signIn(), null);
  options.cancel = false;
  for (const rewrite of [
    (url) => url.replace("callback?", "other?"),
    (url) => url.replace("agi:/", "agi://other/"),
    (url) => url.replace("state=", "state=wrong"),
    (url) => `${url}&state=extra`,
    (url) => `${url}&code=extra`,
    (url) => `${url}#code=fragment`,
    (url) => `${url}&iss=https://other.invalid`,
    (url) => `${url}&error=denied`,
    (url) => `${url}&access_token=unexpected`,
  ]) {
    options.rewrite = rewrite;
    await assert.rejects(client.signIn(), /Invalid Access callback/);
  }
  assert.ok(!calls.includes("authorization_code"));
  assert.equal(await device.read(), null);
});

test("retry one early 401 and forget an invalid or rejected grant", async () => {
  for (const mode of ["invalid", "rejected"]) {
    const { client, options, device, calls } = fixture();
    await client.signIn();
    options.deny = 1;
    assert.equal(await client.check(), email);
    options.deny = 2;
    options.tokenFailure = mode === "invalid";
    assert.equal(await client.check(), null);
    assert.equal(await device.read(), null);
    assert.equal(calls.filter((name) => name === "refresh_token").length, 2);
  }
});

test("a queued sign-out wins over renewal even if revocation is unavailable", async () => {
  const { client, device, options, expire } = fixture();
  await client.signIn();
  expire();
  options.revokeFailure = true;
  const [address, result] = await Promise.all([client.check(), client.signOut()]);
  assert.equal(address, email);
  assert.deepEqual(result, { revoked: false, unauthorized: true });
  assert.equal(await device.read(), null);
});
