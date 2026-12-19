import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import "../../../packages/core/test/setup.ts";
import { TickLog } from "../ticks.mjs";

function checkLog(inclusive) {
  hegel.test((tc) => {
    using db = new DatabaseSync(":memory:");
    const sql = {
      exec(query, ...bindings) {
        const statement = inclusive ? query.replace("id > ?", "id >= ?") : query;
        return db.prepare(statement).all(...bindings);
      },
    };
    let log = new TickLog(sql);
    const model = [];
    const machine = {
      rules: {
        fire() {
          const id = String(model.length + 1);
          const timestamp = new Date(model.length).toISOString();
          assert.equal(log.fire(timestamp), id);
          model.push({ eventId: id, data: { id }, timestamp });
        },
        restart() {
          log = new TickLog(sql);
        },
      },
      invariants: {
        "I5 I6 read a bounded page after any saved cursor": {
          alwaysCheck: true,
          check(tc) {
            const from = tc.draw(gs.integers({ minValue: 0, maxValue: model.length }));
            const max = tc.draw(gs.integers({ minValue: 1, maxValue: 4 }));
            const result = log.read(String(from), max);
            const end = Math.min(from + max, model.length);
            assert.deepEqual(result.events, model.slice(from, end), "wrong replay page");
            assert.equal(result.cursor, String(end));
            assert.equal(result.hasMore ?? false, end < model.length);
            assert.deepEqual(log.read(null, max), { events: [], cursor: String(model.length) });
          },
        },
      },
    };
    hegel.stateful.run(tc, machine, {}, { stepCount: 20 });
  });
}

test("PBT-6 I5 I6 demo ticks replay after SQLite object restarts", () => checkLog(false), 120_000);

test("PBT-6 I6 rejects an inclusive replay boundary", () => {
  assert.throws(() => checkLog(true), /wrong replay page/);
});

test("PBT-6 I6 malformed and future demo cursors cannot start a stream", () => {
  using db = new DatabaseSync(":memory:");
  const log = new TickLog({ exec: (query, ...values) => db.prepare(query).all(...values) });
  for (const cursor of ["", "00", "-1", "1", "1.5", "99999999999999999999", "abc"]) {
    assert.throws(() => log.read(cursor, 1), /Invalid demo cursor/);
  }
});
