import { DatabaseSync } from "node:sqlite";
import type { Message } from "@agi/protocol";
import { expect, test } from "vitest";
import {
  createId,
  createStore,
  decodeCursor,
  durableObjectSql,
  encodeCursor,
  migrate,
  nodeSql,
  type Sql,
  type Store,
} from "../src/index.ts";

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

const eventId = createId("event", 1, new Uint8Array(10));
const retryId = createId("event", 2, new Uint8Array(10));

test("migrate builds version 1 from empty and preserves data on reopening", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const store = createStore(sql, "first");
  expect(store.post(ask)).toBe(true);
  expect(store.apply(ask.id, answer, eventId)).toBe("applied");

  migrate(sql);
  expect(sql.exec("SELECT version FROM migrations ORDER BY version")).toEqual([
    { version: 1 },
    { version: 2 },
  ]);
  const reopened = createStore(sql, "first");
  expect(reopened.apply(ask.id, { ...answer, response: { decision: "denied" } }, retryId)).toBe(
    "replayed",
  );
  expect(reopened.apply(ask.id, { ...answer, idempotencyKey: "answer-b" }, retryId)).toBe(
    "rejected",
  );
  expect(reopened.get(ask.id)).toEqual({ ...ask, status: "answered", response: answer.response });
  expect(reopened.readEvents(undefined, 10)).toEqual({
    kind: "page",
    events: [
      {
        position: 1,
        id: eventId,
        payload: { message_id: ask.id, channel: ask.channel, outcome: "answered" },
      },
    ],
    cursor: encodeCursor(1),
  });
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
  expect(() => store.apply(ask.id, { ...answer, response: { text: "yes" } }, eventId)).toThrow(
    "does not answer the form",
  );
  expect(store.get(ask.id)).toEqual(ask);
  expect(store.readEvents(undefined, 1)).toEqual({
    kind: "page",
    events: [],
    cursor: encodeCursor(0),
  });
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
  expect(() => createStore(abort, "first").apply(ask.id, answer, eventId)).toThrow(
    "failed before commit",
  );
  expect(store.get(ask.id)).toEqual(ask);
  expect(store.readEvents(undefined, 1)).toEqual({
    kind: "page",
    events: [],
    cursor: encodeCursor(0),
  });
  expect(store.apply(ask.id, { ...answer, idempotencyKey: "answer-b" }, eventId)).toBe("applied");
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
  expect(store.apply(ask.id, { operation: "cancel" }, eventId)).toBe("applied");
  expect(store.get(ask.id)).toEqual({ ...ask, status: "cancelled" });
  expect(transactions).toBe(2);
});

test("upgrading an existing v1 inbox preserves prior resolutions and logs new ones", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const before = createStore(sql, "first");
  before.post(ask);
  before.apply(ask.id, answer, eventId);
  const pending = { ...ask, id: createId("message", 2, new Uint8Array(10)) };
  before.post(pending);
  sql.exec("DROP TABLE events");
  sql.exec("DROP TABLE event_heads");
  sql.exec("DELETE FROM migrations WHERE version = 2");

  migrate(sql);
  const store = createStore(sql, "first");
  expect(store.get(ask.id)).toEqual({ ...ask, status: "answered", response: answer.response });
  expect(store.apply(ask.id, answer, retryId)).toBe("replayed");
  expect(store.readEvents(undefined, 1)).toEqual({
    kind: "page",
    events: [],
    cursor: encodeCursor(0),
  });
  expect(store.apply(pending.id, { operation: "expire" }, retryId)).toBe("applied");
  expect(store.readEvents(undefined, 1)).toMatchObject({
    kind: "page",
    events: [{ position: 1, id: retryId, payload: { message_id: pending.id, outcome: "expired" } }],
  });
});

test("a duplicate or invalid event ID rolls back the answer and its position", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const store = createStore(sql, "first");
  const other = { ...ask, id: createId("message", 2, new Uint8Array(10)) };
  store.post(ask);
  store.post(other);
  expect(store.apply(ask.id, answer, eventId)).toBe("applied");
  expect(() => store.apply(other.id, answer, eventId)).toThrow("UNIQUE");
  expect(() => store.apply(other.id, answer, "not-an-event")).toThrow();
  expect(store.get(other.id)).toEqual(other);
  expect(store.apply(other.id, { operation: "cancel" }, retryId)).toBe("applied");
  expect(store.readEvents(encodeCursor(1), 5)).toMatchObject({
    kind: "page",
    events: [{ position: 2, id: retryId, payload: { message_id: other.id, outcome: "cancelled" } }],
  });
});

function cancel(store: Store, position: number) {
  const message_id = createId("message", position, new Uint8Array(10));
  const id = createId("event", position, new Uint8Array(10));
  store.post({ ...ask, id: message_id });
  expect(store.apply(message_id, { operation: "cancel" }, id)).toBe("applied");
  return { position, id, payload: { message_id, channel: ask.channel, outcome: "cancelled" } };
}

test("a trim between pages is reported before any next event, even with no matches", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const store = createStore(sql, "first");
  const first = cancel(store, 1);
  cancel(store, 2);
  const third = cancel(store, 3);
  const page = store.readEvents(undefined, 1);
  expect(page).toEqual({ kind: "page", events: [first], cursor: encodeCursor(1) });
  if (page.kind !== "page") throw new Error("expected first page");
  sql.exec("DELETE FROM events WHERE owner = ? AND position <= ?", "first", 2);
  const notice = { kind: "truncated", cursor: encodeCursor(2) };
  expect(store.readEvents(page.cursor, 1)).toEqual(notice);
  expect(store.readEvents(page.cursor, 1, { channel: "other" })).toEqual(notice);
  expect(store.readEvents(notice.cursor, 1)).toEqual({
    kind: "page",
    events: [third],
    cursor: encodeCursor(3),
  });
});

test("a full trim survives reopening, never resets positions and cannot cross owners", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const other = createStore(sql, "second");
  cancel(createStore(sql, "first"), 1);
  const theirs = cancel(other, 1);
  sql.exec("DELETE FROM events WHERE owner = ?", "first");
  migrate(sql);
  const store = createStore(sql, "first");
  expect(store.readEvents(undefined, 1)).toEqual({ kind: "truncated", cursor: encodeCursor(1) });
  expect(store.readEvents(encodeCursor(1), 1)).toEqual({
    kind: "page",
    events: [],
    cursor: encodeCursor(1),
  });
  const next = cancel(store, 2);
  expect(store.readEvents(encodeCursor(1), 1)).toEqual({
    kind: "page",
    events: [next],
    cursor: encodeCursor(2),
  });
  expect(other.readEvents(undefined, 10)).toEqual({
    kind: "page",
    events: [theirs],
    cursor: encodeCursor(1),
  });
});

test("invalid cursors and page sizes cannot turn into unbounded reads", () => {
  using database = new DatabaseSync(":memory:");
  const sql = nodeSql(database);
  migrate(sql);
  const store = createStore(sql, "first");
  cancel(store, 1);
  for (const token of ["", "?", encodeCursor(2)]) {
    expect(store.readEvents(token, 1)).toEqual({ kind: "invalid_cursor" });
  }
  for (const max of [-1, 0, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(() => store.readEvents(undefined, max)).toThrow(RangeError);
  }
});

test("cursor aliases and positions outside the safe range are rejected", () => {
  for (const position of [0, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
    expect(decodeCursor(encodeCursor(position))).toEqual({ kind: "cursor", position });
  }
  for (const position of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => encodeCursor(position)).toThrow(RangeError);
  }
  for (const token of ["e1_00", "e1_-1", "e1_A", "e1_1.0", "e2_1", "e1_zzzzzzzzzzz"]) {
    expect(decodeCursor(token)).toEqual({ kind: "invalid_cursor" });
  }
});
