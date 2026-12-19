import { deepStrictEqual, strictEqual } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import type { Message } from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import {
  type AskOutcome,
  createId,
  encodeCursor,
  migrate,
  nodeSql,
  type Store,
  type StoreCommand,
  type StoredEvent,
} from "../src/index.ts";
import { forms, plainText, priorities, validResponsesFor } from "./generators.ts";
import { createStore } from "./subjects.ts";

const owners = ["first", "second"] as const;
const ids = [1, 2, 3].map((time) => createId("message", time, new Uint8Array(10)));
const channels = gs.sampledFrom(["builds", "deploys", "alerts"]);
const keys = gs.sampledFrom(["answer-a", "answer-b"]);

interface Inbox {
  store: Store;
  model: Map<string, { message: Message; responseKey?: string }>;
  events: StoredEvent[];
}

type World = Record<(typeof owners)[number], Inbox>;

function target(tc: hegel.TestCase, world: World) {
  const owner = tc.draw(gs.sampledFrom(owners), "owner");
  const id = tc.draw(gs.sampledFrom(ids), "id");
  return { ...world[owner], id };
}

function post({ store, model }: Inbox, message: Message) {
  const fresh = !model.has(message.id);
  if (fresh) model.set(message.id, { message: structuredClone(message) });
  strictEqual(store.post(message), fresh);
}

function resolve(model: Inbox["model"], id: string, command: StoreCommand): AskOutcome | undefined {
  const row = model.get(id);
  if (row?.message.kind !== "ask") return undefined;
  const ask = row.message;
  if (ask.status !== "open") {
    if (command.operation === "answer") {
      return ask.status === "answered" && row.responseKey === command.idempotencyKey
        ? "replayed"
        : "rejected";
    }
    const same =
      command.operation === "cancel" ? ask.status === "cancelled" : ask.status === "expired";
    return same ? "replayed" : "rejected";
  }
  if (command.operation === "answer") {
    row.message = { ...ask, status: "answered", response: structuredClone(command.response) };
    row.responseKey = command.idempotencyKey;
  } else {
    row.message = { ...ask, status: command.operation === "cancel" ? "cancelled" : "expired" };
  }
  return "applied";
}

function apply({ model, store, id, events }: Inbox & { id: string }, command: StoreCommand) {
  const expected = resolve(model, id, command);
  const position = events.length + 1;
  const eventId = createId("event", position, new Uint8Array(10));
  strictEqual(store.apply(id, command, eventId), expected);
  if (expected === "applied") {
    const message = model.get(id)?.message;
    if (message?.kind !== "ask" || message.status === "open") throw new Error("not resolved");
    events.push({
      id: eventId,
      position,
      payload: { message_id: id, channel: message.channel, outcome: message.status },
    });
  }
}

const machine: hegel.stateful.StateMachine<World> = {
  rules: {
    postAsk(tc, world) {
      const inbox = target(tc, world);
      post(inbox, {
        kind: "ask",
        id: inbox.id,
        channel: tc.draw(channels),
        priority: tc.draw(priorities),
        title: tc.draw(plainText(1, 24)),
        form: tc.draw(forms),
        status: "open",
        created_at: "2026-12-18T12:00:00Z",
        expires_at: "2026-12-19T12:00:00Z",
      });
    },
    postNotice(tc, world) {
      const inbox = target(tc, world);
      post(inbox, {
        kind: "notice",
        id: inbox.id,
        channel: tc.draw(channels),
        priority: tc.draw(priorities),
        body: tc.draw(plainText(1, 32)),
        created_at: "2026-12-18T12:00:00Z",
      });
    },
    answer(tc, world) {
      const inbox = target(tc, world);
      const message = inbox.model.get(inbox.id)?.message;
      apply(inbox, {
        operation: "answer",
        idempotencyKey: tc.draw(keys, "key"),
        response:
          message?.kind === "ask" ? tc.draw(validResponsesFor(message.form)) : { text: "ok" },
      });
    },
    cancel(tc, world) {
      apply(target(tc, world), { operation: "cancel" });
    },
    expire(tc, world) {
      apply(target(tc, world), { operation: "expire" });
    },
  },
  invariants: {
    "I1 I8 every message is visible only in its original inbox and channel": {
      alwaysCheck: true,
      check(_tc, world) {
        for (const owner of owners) {
          const { store, model, events } = world[owner];
          for (const id of ids) {
            deepStrictEqual(store.get(id), model.get(id)?.message, `${owner}: ${id}`);
          }
          deepStrictEqual(store.readEvents(undefined, ids.length), {
            kind: "page",
            events,
            cursor: encodeCursor(events.length),
          });
        }
      },
    },
  },
};

test("PBT-5 I1 I8 SQLite matches the model across two owners sharing the same IDs", () =>
  hegel.test((tc) => {
    using database = new DatabaseSync(":memory:");
    const sql = nodeSql(database);
    migrate(sql);
    hegel.stateful.run(
      tc,
      machine,
      {
        first: { store: createStore(sql, "first"), model: new Map(), events: [] },
        second: { store: createStore(sql, "second"), model: new Map(), events: [] },
      },
      { stepCount: 30 },
    );
  }));
