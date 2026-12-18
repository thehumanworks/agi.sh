import { strictEqual } from "node:assert";
import { LIMITS } from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import { createPostLimiter } from "./subjects.ts";

const limit = LIMITS.postsPerMinutePerOwner;
const minute = 60_000;

test("PBT-8 no rolling minute admits more than the posting limit", () =>
  hegel.test((tc) => {
    const span = tc.draw(gs.integers({ minValue: 0, maxValue: 3 * minute }), "span");
    const start = minute - 1;
    const arrivals = tc.draw(
      gs.arrays(gs.integers({ minValue: start, maxValue: start + span }), {
        minSize: limit + 1,
        maxSize: 3 * limit,
      }),
      "arrivals",
    );
    let now = 0;
    const admit = createPostLimiter(() => now);
    const accepted: number[] = [];
    for (now of arrivals.toSorted((a, b) => a - b)) {
      const previous = accepted.at(-limit);
      const due = previous === undefined || now >= previous + minute;
      const { allowed } = admit("owner");
      strictEqual(allowed, due);
      if (allowed) accepted.push(now);
    }
  }));

interface World {
  now: number;
  admit: ReturnType<typeof createPostLimiter>;
  accepted: Record<"a" | "b", number[]>;
}

const machine: hegel.stateful.StateMachine<World> = {
  rules: {
    advance(tc, world) {
      world.now += tc.draw(
        gs.oneOf(
          gs.integers({ minValue: 0, maxValue: 2 * minute }),
          gs.sampledFrom([1, minute - 1, minute, minute + 1]),
        ),
        "milliseconds",
      );
    },
    post(tc, world) {
      const owner = tc.draw(gs.sampledFrom(["a", "b"] as const), "owner");
      const count = tc.draw(gs.integers({ minValue: 1, maxValue: limit + 1 }), "burst");
      const history = world.accepted[owner];
      for (let i = 0; i < count; i++) {
        const result = world.admit(owner);
        const oldest = history.at(-limit);
        if (oldest !== undefined && oldest + minute > world.now) {
          if (result.allowed) throw new Error("admitted over the owner's limit");
          strictEqual(result.retryAfterSeconds, Math.ceil((oldest + minute - world.now) / 1000));
        } else {
          strictEqual(result.allowed, true);
          history.push(world.now);
        }
      }
    },
  },
  invariants: {
    "each owner's allowance is independent": (_tc, world) => {
      for (const history of Object.values(world.accepted)) {
        if (history.filter((time) => time > world.now - minute).length > limit) {
          throw new Error("too many admissions in the last minute");
        }
      }
    },
  },
};

test("PBT-8 bursts, denials and retries share a window only for the same owner", () =>
  hegel.test((tc) => {
    const world: World = {
      now: minute - 1,
      admit: createPostLimiter(() => world.now),
      accepted: { a: [], b: [] },
    };
    hegel.stateful.run(tc, machine, world, { stepCount: 20 });
  }));
