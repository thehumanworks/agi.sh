import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { checkClaims } from "./check-claims.mjs";

const copy = {
  connect: { clients: { "Claude Code": ["Connect"], Pi: ["Install"], Codex: ["Add"] } },
};
const documented = {
  "Claude Code": { status: "documented" },
  Pi: { status: "documented" },
  Codex: { status: "not supported" },
};

test("copy cannot award a badge on its own", () => {
  assert.throws(() => checkClaims({ ...copy, headline: "Proven." }, documented), /Unscoped/);
  const edited = structuredClone(copy);
  edited.connect.clients.Pi.push("PROVEN in Pi.");
  assert.throws(() => checkClaims(edited, documented), /Pi.*P5/);
});

test("missing clients and invented statuses fail closed", () => {
  assert.throws(() => checkClaims(copy, { ...documented, Pi: undefined }), /Pi/);
  assert.throws(() => checkClaims(copy, { ...documented, Pi: { status: "ready" } }), /unknown/);
});

test("only the right proof file can back a proven entry", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agi-claims-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = pathToFileURL(`${dir}/`);
  const prove = (proof) =>
    checkClaims(copy, { ...documented, Pi: { status: "proven", proof } }, root);
  assert.throws(() => prove(), /Pi.*P5/);
  assert.throws(() => prove("docs/proofs/P5.md"), /Pi.*P5/);
  mkdirSync(join(dir, "docs/proofs"), { recursive: true });
  writeFileSync(join(dir, "docs/proofs/P4.md"), "Another harness");
  assert.throws(() => prove("docs/proofs/P4.md"), /Pi.*P5/);
  writeFileSync(join(dir, "docs/proofs/P5.md"), "Pi run");
  prove("docs/proofs/P5.md");
});
