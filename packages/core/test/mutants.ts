// Deliberately broken implementations. A property that passes against one of
// these is not testing anything (spec 5.7, rule 6). `task mutants` runs the
// property tests against each and requires a failure.
import {
  type AskResolvedArguments,
  type AskResolvedPayload,
  type Form,
  ID_PREFIXES,
  type IdKind,
  LIMITS,
  type Message,
  type Response,
  TOOLS,
} from "@agi/protocol";
import {
  type AskCommand,
  type AskSnapshot,
  type AskStep,
  buildPush,
  createId,
  createPostLimiter,
  createStore,
  decodeCursor,
  encodeCursor,
  type Sql,
  type Store,
  transition,
  type Validation,
  validateResponse,
} from "../src/index.ts";

export function storeIncludesCursor(sql: Sql, owner: string): Store {
  const store = createStore(sql, owner);
  return {
    ...store,
    readEvents(cursor, max, filter) {
      const start = decodeCursor(cursor ?? encodeCursor(0));
      if (start.kind === "cursor" && start.position > 0) {
        return store.readEvents(encodeCursor(start.position - 1), max, filter);
      }
      return store.readEvents(cursor, max, filter);
    },
  };
}

export function storeSkipsNotice(sql: Sql, owner: string): Store {
  const store = createStore(sql, owner);
  return {
    ...store,
    readEvents(cursor, max, filter) {
      const result = store.readEvents(cursor, max, filter);
      return result.kind === "truncated" ? store.readEvents(result.cursor, max, filter) : result;
    },
  };
}

export function storeIgnoresFilter(sql: Sql, owner: string): Store {
  const store = createStore(sql, owner);
  return { ...store, readEvents: (cursor, max) => store.readEvents(cursor, max) };
}

export function decodeLooseCursor(token: string) {
  return decodeCursor(token.trim());
}

export function decodeNarrowCursor(token: string) {
  const decoded = decodeCursor(token);
  if (decoded.kind === "cursor") decoded.position = decoded.position >>> 0;
  return decoded;
}

export function storeIgnoresOwner(sql: Sql): Store {
  return createStore(sql, "shared");
}

export function storeMovesChannel(sql: Sql, owner: string): Store {
  const store = createStore(sql, owner);
  return {
    ...store,
    post(message) {
      const inserted = store.post(message);
      if (!inserted) {
        sql.exec(
          "UPDATE messages SET channel = ? WHERE owner = ? AND id = ?",
          message.channel,
          owner,
          message.id,
        );
      }
      return inserted;
    },
  };
}

/** Bug: an answer overwrites an ask that is already final. */
export function transitionOverwrites(ask: AskSnapshot, command: AskCommand): AskStep {
  if (command.operation === "answer")
    return transition({ state: "open", responseKey: null }, command);
  return transition(ask, command);
}

/** Bug: any answer to an answered ask is reported as a replay, whatever its key. */
export function transitionIgnoresKey(ask: AskSnapshot, command: AskCommand): AskStep {
  const step = transition(ask, command);
  if (command.operation === "answer" && ask.state === "answered") {
    return { ...step, outcome: "replayed" };
  }
  return step;
}

/** Bug: a choice response may name options the form never offered. */
export function validateAnyOption(form: Form, response: unknown): Validation<Response> {
  if (form.kind === "choice" && typeof response === "object" && response !== null) {
    const selected = (response as { selected?: unknown }).selected;
    if (
      Array.isArray(selected) &&
      selected.length > 0 &&
      new Set(selected).size === selected.length
    ) {
      const max = form.multiple === true ? form.options.length : 1;
      if (selected.length <= max && selected.every((id) => typeof id === "string")) {
        return { ok: true, value: response as Response };
      }
    }
  }
  return validateResponse(form, response);
}

/** Bug: the random part comes first, so IDs no longer sort by time. */
export function createIdRandomFirst(kind: IdKind, timeMs: number, randomness: Uint8Array): string {
  const id = createId(kind, timeMs, randomness);
  const body = id.slice(ID_PREFIXES[kind].length + 1);
  return `${ID_PREFIXES[kind]}_${body.slice(10)}${body.slice(0, 10)}`;
}

/** Bug: a title over the limit is cut to size and accepted, instead of refused (spec 4.9). */
export const postAskInputLooseTitle = {
  safeParse(input: unknown) {
    if (typeof input === "object" && input !== null && "title" in input) {
      const { title } = input;
      if (typeof title === "string") {
        return TOOLS.post_ask.input.safeParse({
          ...input,
          title: title.slice(0, LIMITS.titleMaxLength),
        });
      }
    }
    return TOOLS.post_ask.input.safeParse(input);
  },
};

/** Bug: a subscription to one message also receives every other message on the channel. */
export function matchesIgnoringMessageId(
  args: AskResolvedArguments,
  payload: AskResolvedPayload,
): boolean {
  return args.channel === undefined || args.channel === payload.channel;
}

export function fixedMinuteLimiter(clock: () => number) {
  const admit = createPostLimiter(clock);
  return (owner: string) => admit(`${owner}:${Math.floor(clock() / 60_000)}`);
}

export function unboundedPush(message: Message) {
  const push = buildPush(message);
  const payload = JSON.parse(push.body);
  payload.aps.alert.body = message.body;
  return { ...push, body: JSON.stringify(payload) };
}

export function splitCharacterPush(message: Message) {
  const push = buildPush(message);
  const payload = JSON.parse(push.body);
  const alert = payload.aps.alert;
  if (alert.body !== message.body && alert.body.endsWith("\u0301…")) {
    alert.body = `${alert.body.slice(0, -2)}…`;
  }
  return { ...push, body: JSON.stringify(payload) };
}
