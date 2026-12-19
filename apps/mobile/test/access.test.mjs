import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createAccess } from "../src/access.ts";

const issuer = "https://nothumanlabs.cloudflareaccess.com";
const oauth = `${issuer}/cdn-cgi/access/oauth`;
const resource = "https://agi.thehuman.sh/api/whoami";
const redirectUri = "sh.thehuman.agi:/oauth/callback";
const email = "owner@example.invalid";

function fixture() {
  let now = 0;
  let stored = null;
  const clientId = randomUUID();
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomUUID();
  const code = randomUUID();
  const calls = [];
  const options = {
    rewrite: (url) => url,
    cancel: false,
    tokenFailure: false,
    revokeFailure: false,
    rotate: true,
    deny: 0,
  };
  let access;
  let refresh;
  const device = {
    read: async () => stored,
    write: async (value) => {
      stored = value;
    },
    remove: async () => {
      stored = null;
    },
    now: () => now,
    async authorize(input) {
      calls.push("browser");
      assert.deepEqual(input, {
        clientId,
        authorizationEndpoint: `${oauth}/authorization`,
        redirectUri,
        resource,
      });
      if (options.cancel) return null;
      const url = options.rewrite(`${redirectUri}?state=${state}&code=${code}`);
      return { url, verifier, state };
    },
    async fetch(url, init) {
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.ok(init.signal);
      if (url === resource) {
        const authorized = init.headers?.Authorization === `Bearer ${access}`;
        calls.push(authorized ? "whoami" : "anonymous");
        if (authorized && options.deny-- <= 0) return Response.json({ email });
        return new Response(null, { status: 401 });
      }
      assert.equal(init.method, "POST");
      if (url === `${oauth}/registration`) {
        calls.push("register");
        const client = JSON.parse(init.body);
        assert.deepEqual(client.redirect_uris, [redirectUri]);
        assert.equal(client.token_endpoint_auth_method, "none");
        assert.deepEqual(client.grant_types, ["authorization_code", "refresh_token"]);
        return Response.json({ ...client, client_id: clientId }, { status: 201 });
      }
      const fields = new URLSearchParams(init.body);
      assert.equal(fields.get("client_id"), clientId);
      assert.ok(!fields.has("client_secret"));
      if (url === `${oauth}/revoke`) {
        calls.push("revoke");
        assert.equal(stored, null);
        assert.ok([access, refresh].includes(fields.get("token")));
        if (options.revokeFailure) throw new Error("offline");
        return new Response(null, { status: 200 });
      }
      assert.equal(url, `${oauth}/token`);
      assert.equal(fields.get("resource"), resource);
      const grant = fields.get("grant_type");
      calls.push(grant);
      if (grant === "authorization_code") {
        assert.equal(fields.get("redirect_uri"), redirectUri);
        assert.equal(fields.get("code"), code);
        assert.equal(
          createHash("sha256").update(fields.get("code_verifier")).digest("base64url"),
          challenge,
        );
      } else {
        assert.equal(grant, "refresh_token");
        assert.ok(fields.get("refresh_token") === refresh);
        if (options.tokenFailure) return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      access = randomUUID();
      const replace = !refresh || options.rotate;
      if (replace) refresh = randomUUID();
      return Response.json({
        token_type: "Bearer",
        expires_in: 300,
        access_token: access,
        ...(replace && { refresh_token: refresh }),
      });
    },
  };
  return {
    device,
    client: createAccess(device),
    calls,
    options,
    expire: () => {
      now += 301_000;
    },
  };
}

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
