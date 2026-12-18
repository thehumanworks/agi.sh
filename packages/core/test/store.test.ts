import { DatabaseSync } from "node:sqlite";
import type { Message } from "@agi/protocol";
import { expect, test } from "vitest";
import { createStore, durableObjectSql, migrate, nodeSql, type Sql } from "../src/index.ts";

const ask = {
  id: "msg_00000000000000000000000001",
  kind: "ask",
  channel: "builds",
  title: "Ship it?",
  priority: "high",
  form: { kind: "approve" },
  status: "open",
  created_at: "2026-12-18T12:00:00Z",
  expires_at: "2026-12-19T12:00:00Z",
} satisfies Message;

const answer = {
  operation: "answer",
  response: { decision: "approved" },
  idempotencyKey: "answer-a",
} as const;

test("migrate builds version 1 from empty and preserves data on reopening", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const store = createStore(sql, "first");
  expect(store.post(ask)).toBe(true);
  expect(store.apply(ask.id, answer)).toBe("applied");

  migrate(sql);
  expect(sql.exec("SELECT version FROM migrations")).toEqual([{ version: 1 }]);
  const reopened = createStore(sql, "first");
  expect(reopened.apply(ask.id, { ...answer, response: { decision: "denied" } })).toBe("replayed");
  expect(reopened.apply(ask.id, { ...answer, idempotencyKey: "answer-b" })).toBe("rejected");
  expect(reopened.get(ask.id)).toEqual({ ...ask, status: "answered", response: answer.response });
});

test("failed migrations roll back and a newer schema is refused", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  sql.exec("CREATE TABLE messages (unexpected TEXT)");
  expect(() => migrate(sql)).toThrow("already exists");
  expect(sql.exec("SELECT name FROM sqlite_schema WHERE type = 'table'")).toEqual([
    { name: "messages" },
  ]);
  sql.exec("CREATE TABLE migrations (version INTEGER PRIMARY KEY)");
  sql.exec("INSERT INTO migrations (version) VALUES (99)");
  expect(() => migrate(sql)).toThrow("unsupported schema version");
});

test("posting a final ask or answering with the wrong form cannot bypass the lifecycle", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const store = createStore(sql, "first");
  expect(() => store.post({ ...ask, status: "expired" })).toThrow("must be open");
  expect(store.post(ask)).toBe(true);
  expect(() => store.apply(ask.id, { ...answer, response: { text: "yes" } })).toThrow(
    "does not answer the form",
  );
  expect(store.get(ask.id)).toEqual(ask);
});

test("a failure after the transition rolls back the state, response and key together", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const store = createStore(sql, "first");
  store.post(ask);
  const abort: Sql = {
    ...sql,
    transactionSync(run) {
      return sql.transactionSync(() => {
        run();
        throw new Error("failed before commit");
      });
    },
  };
  expect(() => createStore(abort, "first").apply(ask.id, answer)).toThrow("failed before commit");
  expect(store.get(ask.id)).toEqual(ask);
  expect(store.apply(ask.id, { ...answer, idempotencyKey: "answer-b" })).toBe("applied");
});

test("the Durable Object adapter binds values, consumes cursors and delegates transactions", () => {
  using database = new DatabaseSync(":memory:");
  const node = nodeSql(database);
  let transactions = 0;
  const sql = durableObjectSql({
    sql: {
      exec(statement, ...bindings) {
        const rows = node.exec(statement, ...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync(run) {
      transactions += 1;
      return node.transactionSync(run);
    },
  });
  migrate(sql);
  const store = createStore(sql, "owner's inbox");
  store.post(ask);
  expect(store.apply(ask.id, { operation: "cancel" })).toBe("applied");
  expect(store.get(ask.id)).toEqual({ ...ask, status: "cancelled" });
  expect(transactions).toBe(2);
});
