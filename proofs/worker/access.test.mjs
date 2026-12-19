import assert from "node:assert/strict";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker from "./worker.mjs";

const issuer = "https://nothumanlabs.cloudflareaccess.com";
const url = "https://agi.thehuman.sh/api/whoami";
const env = { ACCESS_AUD: "test-audience", OWNER_EMAIL: "owner@example.invalid" };

test("the API and Inspector see only a verified owner", async (t) => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = await exportJWK(publicKey);
  t.mock.method(globalThis, "fetch", async (target) => {
    assert.equal(String(target), `${issuer}/cdn-cgi/access/certs`);
    return Response.json({ keys: [{ ...key, kid: "fixture" }] });
  });
  const sign = (claims, signingKey = privateKey) =>
    new SignJWT({
      iss: issuer,
      aud: [env.ACCESS_AUD],
      sub: "person",
      email: env.OWNER_EMAIL,
      exp: 4_000_000_000,
      ...claims,
    })
      .setProtectedHeader({ alg: "RS256", kid: "fixture" })
      .sign(signingKey);
  const read = (jwt) =>
    worker.fetch(new Request(url, { headers: { "Cf-Access-Jwt-Assertion": jwt } }), env);

  for (const path of ["/api", "/api/whoami", "/mcp", "/mcp/other"]) {
    const request = new Request(new URL(path, url));
    assert.equal((await worker.fetch(request, env)).status, 401);
  }
  for (const claims of [
    { iss: "https://other.invalid" },
    { aud: "another-app" },
    { exp: 0 },
    { exp: undefined },
    { email: "other@example.invalid" },
  ]) {
    assert.equal((await read(await sign(claims))).status, 401);
  }
  const other = await generateKeyPair("RS256");
  assert.equal((await read(await sign({}, other.privateKey))).status, 401);

  const assertion = await sign({});
  const response = await read(assertion);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const identity = await response.json();
  assert.deepEqual(identity, { email: env.OWNER_EMAIL });

  const request = new Request(new URL("/mcp", url), {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "Cf-Access-Jwt-Assertion": assertion,
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "resources/read",
      "Mcp-Name": url,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/read",
      params: {
        uri: url,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const result = await worker.fetch(request, env);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse((await result.json()).result.contents[0].text), identity);
});
