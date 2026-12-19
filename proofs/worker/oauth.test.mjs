import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { signIn } from "./events/access.mjs";

const resource = "https://agi.thehuman.sh/mcp";
const issuer = "https://nothumanlabs.cloudflareaccess.com";
const metadata = "https://agi.thehuman.sh/.well-known/cloudflare-access-protected-resource/mcp";

test("the proof client registers, rejects an unrelated callback and exchanges the PKCE code", async (t) => {
  const loopback = globalThis.fetch;
  const token = crypto.randomUUID();
  let redirect;
  let challenge;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    switch (request.url) {
      case resource:
        return new Response(null, {
          status: 401,
          headers: { "WWW-Authenticate": `Bearer resource_metadata="${metadata}"` },
        });
      case metadata:
        return Response.json({ resource, authorization_servers: [issuer] });
      case `${issuer}/.well-known/oauth-authorization-server`:
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          registration_endpoint: `${issuer}/register`,
          token_endpoint: `${issuer}/token`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          code_challenge_methods_supported: ["S256"],
        });
      case `${issuer}/register`: {
        const client = await request.json();
        [redirect] = client.redirect_uris;
        assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
        assert.equal(client.token_endpoint_auth_method, "none");
        return Response.json({ ...client, client_id: "local" }, { status: 201 });
      }
      case `${issuer}/token`: {
        const form = new URLSearchParams(await request.text());
        assert.equal(form.get("grant_type"), "authorization_code");
        assert.equal(form.get("client_id"), "local");
        assert.equal(form.get("redirect_uri"), redirect);
        assert.equal(form.get("code"), "fixture");
        assert.equal(
          createHash("sha256").update(form.get("code_verifier")).digest("base64url"),
          challenge,
        );
        return Response.json({ token_type: "Bearer", access_token: token, expires_in: 900 });
      }
      default:
        throw new Error("Unexpected OAuth request");
    }
  });
  const session = await signIn(async (url) => {
    assert.equal(url.origin + url.pathname, `${issuer}/authorize`);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    challenge = url.searchParams.get("code_challenge");
    const state = url.searchParams.get("state");
    assert.ok(state);
    assert.equal((await loopback(`${redirect}?code=wrong&state=unrelated`)).status, 400);
    assert.equal((await loopback(`${redirect}?code=fixture&state=${state}`)).status, 200);
  });
  assert.equal(session.origin, new URL(resource).origin);
  assert.ok(session.headers.Authorization === `Bearer ${token}`);
});
