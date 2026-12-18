import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { syncSecrets } from "./sync-secrets.mjs";

const values = {
  DOPPLER_PROJECT: "agi-sh",
  DOPPLER_CONFIG: "stg",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "deploy-only",
  OWNER_EMAIL: "fixture",
  APNS_KEY_ID: "key-id",
  APNS_TEAM_ID: "team-id",
  APNS_PRIVATE_KEY: "first line\nsecond line\n",
};

test("dry run is offline and prints only the binding names in the empty template", () => {
  const output = execFileSync("scripts/sync-secrets.sh", ["--dry-run"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...values },
  });
  assert.equal(output.replaceAll("\n", "=\n"), readFileSync(".dev.vars.example", "utf8"));
});

test("one bulk update preserves multiline values and excludes deployment credentials", async () => {
  const calls = [];
  const names = await syncSecrets(["staging"], "read-only", async (url, options) => {
    calls.push({ url, ...options });
    return Response.json(calls.length === 1 ? values : { success: true });
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get("config"), "stg");
  assert.equal(calls[0].url.searchParams.get("format"), "json");
  assert.equal(calls[1].method, "PATCH");
  assert.equal(
    calls[1].url.pathname,
    `/client/v4/accounts/${values.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/agi-sh-staging/secrets-bulk`,
  );
  const { secrets } = JSON.parse(calls[1].body);
  assert.deepEqual(Object.keys(secrets), names);
  assert.deepEqual(names, ["OWNER_EMAIL", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_PRIVATE_KEY"]);
  for (const name of names)
    assert.deepEqual(secrets[name], { type: "secret_text", name, text: values[name] });
});

test("a wrong config, missing value or unknown name cannot cause a write", async () => {
  let writes = 0;
  const read = async (_url, options) => {
    if (options.method) writes++;
    return Response.json({ ...values, APNS_KEY_ID: "" });
  };
  await assert.rejects(syncSecrets(["production"], "test", read), /Wrong Doppler/);
  await assert.rejects(syncSecrets(["staging"], "test", read), /Missing APNS_KEY_ID/);
  await assert.rejects(syncSecrets(["staging", "CLOUDFLARE_API_TOKEN"], "test", read), /Usage/);
  assert.equal(writes, 0);
});

test("the identity proof sends only OWNER_EMAIL and never echoes a provider error body", async () => {
  let update;
  await assert.rejects(
    syncSecrets(["production", "OWNER_EMAIL"], "test", async (url, options) => {
      if (!options.method) return Response.json({ ...values, DOPPLER_CONFIG: "prd" });
      update = { url, ...options };
      return new Response(values.OWNER_EMAIL, { status: 400 });
    }),
    { message: "api.cloudflare.com returned HTTP 400" },
  );
  assert.match(update.url.pathname, /\/workers\/scripts\/agi-sh\/secrets-bulk$/);
  assert.deepEqual(Object.keys(JSON.parse(update.body).secrets), ["OWNER_EMAIL"]);
});
