import assert from "node:assert/strict";
import * as hegel from "@hegeldev/hegel";
import { test } from "vitest";
import "../../../../packages/core/test/setup.ts";
import { createAccess } from "../../src/access.ts";
import { email, fixture } from "../fixture.mjs";

function checkSession(keepGrant) {
  return hegel.testAsync(async (tc) => {
    let sequence = 0;
    const { device, calls, options, expire } = fixture(() => `item-${++sequence}`, "v".repeat(64));
    if (keepGrant) device.remove = async () => {};
    let app = createAccess(device);
    let expected = null;
    let browsers = 0;
    const machine = {
      rules: {
        async signIn() {
          assert.equal(await app.signIn(), email);
          expected = email;
          browsers++;
        },
        async signOut() {
          await app.signOut();
          expected = null;
        },
        restart() {
          app = createAccess(device);
        },
        renew() {
          expire();
          options.rotate = !options.rotate;
        },
        async rejected() {
          expire();
          options.tokenFailure = true;
          assert.equal(await app.check(), null);
          options.tokenFailure = false;
          expected = null;
        },
        async signOutDuringRenewal() {
          expire();
          const [first] = await Promise.all([app.check(), app.signOut()]);
          assert.equal(first, expected);
          expected = null;
        },
      },
      invariants: {
        "only explicit sign-in can restore a session": {
          alwaysCheck: true,
          async check() {
            assert.equal((await device.read()) !== null, expected !== null, "wrong stored session");
            assert.equal(await app.check(), expected);
            assert.equal(calls.filter((call) => call === "browser").length, browsers);
          },
        },
      },
    };
    await hegel.stateful.runAsync(tc, machine, {}, { stepCount: 15 });
  });
}

test("Access renewals and app restarts respect sign-out", () => checkSession(false), 120_000);

test("Access detects a missed deletion on sign-out", async () => {
  await assert.rejects(checkSession(true), /wrong stored session/);
});
