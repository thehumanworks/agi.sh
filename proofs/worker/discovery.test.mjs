import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./worker.mjs";

test("cold MCP sign-in discovers the same Access issuer without a cached challenge", async () => {
  const origin = "https://agi.thehuman.sh";
  const path = "/.well-known/oauth-protected-resource/mcp";
  const get = (url, method = "GET") => worker.fetch(new Request(url, { method }), {});
  const metadata = await get(`https://ignored.invalid${path}`);
  assert.equal(metadata.status, 200);
  assert.deepEqual(await metadata.json(), {
    resource: `${origin}/mcp`,
    authorization_servers: ["https://nothumanlabs.cloudflareaccess.com"],
  });
  assert.equal((await get(origin + path, "POST")).status, 404);
  assert.equal((await get(`${origin}/.well-known/oauth-protected-resource`)).status, 404);
  assert.equal((await get(`${origin}/mcp`)).status, 401);
});
