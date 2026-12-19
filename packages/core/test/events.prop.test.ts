import { deepStrictEqual, strictEqual } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { ASK_FINAL_STATES, type AskResolvedArguments } from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import {
  createId,
  migrate,
  nodeSql,
  type Store,
  type StoreCommand,
  type StoredEvent,
} from "../src/index.ts";
import { createStore, decodeCursor, encodeCursor } from "./subjects.ts";

const channels = gs.sampledFrom(["deploys", "builds", "alerts"]);
const outcomes = gs.sampledFrom(ASK_FINAL_STATES);
const positions = gs.integers({ minValue: 0, maxValue: Number.MAX_SAFE_INTEGER });

function fill(tc: hegel.TestCase, store: Store, size: number): StoredEvent[] {
  const log: StoredEvent[] = [];
  for (let position = 1; position <= size; position++) {
    const message_id = createId("message", position, new Uint8Array(10));
    const id = createId("event", 0, new Uint8Array(10).fill(size - position));
    const channel = tc.draw(channels);
    const outcome = tc.draw(outcomes);
    store.post({
      id: message_id,
      kind: "ask",
      channel,
      title: "Ready?",
      priority: "normal",
      form: { kind: "approve" },
      status: "open",
      created_at: "2026-12-18T12:00:00Z",
      expires_at: "2026-12-19T12:00:00Z",
    });
    const command: StoreCommand =
      outcome === "answered"
        ? { operation: "answer", response: { decision: "approved" }, idempotencyKey: "answer-a" }
        : { operation: outcome === "cancelled" ? "cancel" : "expire" };
    strictEqual(store.apply(message_id, command, id), "applied");
    log.push({ position, id, payload: { message_id, channel, outcome } });
  }
  return log;
}

test("PBT-6 I5 I6 every page resumes strictly after its cursor with exactly the matching events", () =>
  hegel.test((tc) => {
    using database = new DatabaseSync(":memory:");
    const sql = nodeSql(database);
    migrate(sql);
    const store = createStore(sql, "first");
    const size = tc.draw(gs.integers({ minValue: 0, maxValue: 12 }), "size");
    const log = fill(tc, store, size);
    const start = tc.draw(gs.integers({ minValue: 0, maxValue: size }), "start");
    const trimmed = tc.draw(gs.integers({ minValue: 0, maxValue: size }), "trim");
    sql.exec("DELETE FROM events WHERE owner = ? AND position <= ?", "first", trimmed);
    const max = tc.draw(
      gs.oneOf(
        gs.integers({ minValue: 1, maxValue: 4 }),
        gs.integers({ minValue: 1, maxValue: Number.MAX_SAFE_INTEGER }),
      ),
      "page size",
    );
    const filter: AskResolvedArguments = {};
    if (tc.draw(gs.booleans())) filter.channel = tc.draw(channels);
    if (tc.draw(gs.booleans())) {
      const index = tc.draw(gs.integers({ minValue: 0, maxValue: size }));
      filter.message_id =
        log[index]?.payload.message_id ?? createId("message", 0, new Uint8Array(10));
    }

    for (const args of [{}, filter]) {
      let cursor = encodeCursor(start);
      if (start < trimmed) {
        const notice = store.readEvents(cursor, max, args);
        strictEqual(notice.kind, "truncated");
        strictEqual(notice.cursor, encodeCursor(trimmed));
        cursor = notice.cursor;
      }
      const expected = log.filter(
        ({ position, payload }) =>
          position > start &&
          position > trimmed &&
          (args.channel === undefined || args.channel === payload.channel) &&
          (args.message_id === undefined || args.message_id === payload.message_id),
      );
      for (let offset = 0; ; offset += max) {
        const page = store.readEvents(cursor, max, args);
        strictEqual(page.kind, "page");
        const slice = expected.slice(offset, offset + max);
        deepStrictEqual(page.events, slice);
        strictEqual(page.cursor, encodeCursor(slice.at(-1)?.position ?? size));
        if (slice.length === 0) break;
        cursor = page.cursor;
      }
    }
  }));

test("PBT-7 I6 cursors round-trip every valid position", () =>
  hegel.test((tc) => {
    const position = tc.draw(positions, "position");
    deepStrictEqual(decodeCursor(encodeCursor(position)), { kind: "cursor", position });
  }));

test("PBT-7 I6 arbitrary strings yield a canonical cursor or a typed error", () =>
  hegel.test((tc) => {
    const valid = encodeCursor(tc.draw(positions));
    const arbitrary = tc.draw(gs.text({ maxSize: 512 }), "arbitrary");
    for (const token of [
      arbitrary,
      `${valid} `,
      `${valid}!`,
      valid.slice(1),
      `${valid}${arbitrary}`,
    ]) {
      const decoded = decodeCursor(token);
      if (decoded.kind === "cursor") strictEqual(encodeCursor(decoded.position), token);
      else deepStrictEqual(decoded, { kind: "invalid_cursor" });
    }
  }));
