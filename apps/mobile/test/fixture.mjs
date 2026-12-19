import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createAccess } from "../src/access.ts";

const issuer = "https://nothumanlabs.cloudflareaccess.com";
const oauth = `${issuer}/cdn-cgi/access/oauth`;
const resource = "https://agi.thehuman.sh/api/whoami";
const redirectUri = "sh.thehuman.agi:/oauth/callback";
export const email = "owner@example.invalid";

export function fixture(id = randomUUID, verifier = randomBytes(48).toString("base64url")) {
  let now = 0;
  let stored = null;
  const clientId = id();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = id();
  const code = id();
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
      access = id();
      const replace = grant === "authorization_code" || options.rotate;
      if (replace) refresh = id();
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
