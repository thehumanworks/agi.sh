import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./worker.mjs";

const get = (path, commit) =>
  worker.fetch(new Request(`https://agi.thehuman.sh${path}`), { COMMIT: commit });

test("health reports the deployed revision without caching it", async () => {
  for (const commit of ["a".repeat(40), "b".repeat(40)]) {
    const response = await get("/healthz", commit);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(await response.text(), commit);
  }
});

test("the root is public and unknown paths do not serve the greeting", async () => {
  assert.equal(await (await get("/")).text(), "Hello from agi.sh");
  assert.equal((await get("/unknown")).status, 404);
});
