import { ID_PREFIXES, type IdKind, idPattern } from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import { createId, timeOfId } from "./subjects.ts";

const kinds = gs.sampledFrom(Object.keys(ID_PREFIXES) as IdKind[]);
const times = gs.integers({ minValue: 0, maxValue: 2 ** 48 - 1 });
const randomness = gs.binary({ minSize: 10, maxSize: 10 });

test("PBT-1 I1 an ID has its kind's prefix and shape, and remembers its time", () =>
  hegel.test((tc) => {
    const kind = tc.draw(kinds, "kind");
    const timeMs = tc.draw(times, "timeMs");
    const id = createId(kind, timeMs, tc.draw(randomness, "randomness"));
    if (!idPattern(kind).test(id)) throw new Error(`${id} does not match the ${kind} pattern`);
    if (timeOfId(id) !== timeMs) throw new Error(`${id} decodes to ${timeOfId(id)}, not ${timeMs}`);
  }));

test("PBT-1 I1 IDs sort by creation time", () =>
  hegel.test((tc) => {
    const kind = tc.draw(kinds, "kind");
    const earlier = tc.draw(times, "earlier");
    const later = tc.draw(times, "later");
    tc.assume(earlier < later);
    const first = createId(kind, earlier, tc.draw(randomness, "first randomness"));
    const second = createId(kind, later, tc.draw(randomness, "second randomness"));
    if (!(first < second)) throw new Error(`${first} should sort before ${second}`);
  }));

test("PBT-1 I1 IDs made at the same instant differ when their randomness differs", () =>
  hegel.test((tc) => {
    const kind = tc.draw(kinds, "kind");
    const timeMs = tc.draw(times, "timeMs");
    const a = tc.draw(randomness, "a");
    const b = tc.draw(randomness, "b");
    tc.assume(a.some((byte, index) => byte !== b[index]));
    if (createId(kind, timeMs, a) === createId(kind, timeMs, b)) {
      throw new Error("two different random parts produced the same ID");
    }
  }));
