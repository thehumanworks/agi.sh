import { type AskResolvedArguments, Message, type Response } from "@agi/protocol";
import { type AskCommand, type AskOutcome, NEW_ASK, transition } from "./ask.ts";
import { appendEvent, type EventPage, readEvents } from "./event-log.ts";
import { validateResponse } from "./forms.ts";
import type { Sql } from "./sql.ts";

export type StoreCommand =
  | Exclude<AskCommand, { operation: "answer" }>
  | (Extract<AskCommand, { operation: "answer" }> & { response: Response });

export interface Store {
  post(message: Message): boolean;
  get(id: string): Message | undefined;
  apply(id: string, command: StoreCommand, eventId: string): AskOutcome | undefined;
  readEvents(cursor: string | undefined, max: number, filter?: AskResolvedArguments): EventPage;
}

function initial(message: Message) {
  if (message.kind === "notice") return { fields: message, status: null };
  const { status, response, ...fields } = message;
  if (status !== NEW_ASK.state || response !== undefined) {
    throw new Error("a new ask must be open");
  }
  return { fields, status };
}

export function createStore(sql: Sql, owner: string): Store {
  function read(id: string) {
    const [row] = sql.exec(
      `SELECT channel, content, status, response, response_key FROM messages
       WHERE owner = ? AND id = ?`,
      owner,
      id,
    );
    if (row === undefined) return undefined;
    const message = Message.parse({
      ...JSON.parse(row.content as string),
      id,
      channel: row.channel,
      ...(row.status === null ? {} : { status: row.status }),
      ...(row.response === null ? {} : { response: JSON.parse(row.response as string) }),
    });
    return { message, responseKey: row.response_key as string | null };
  }

  return {
    post(message) {
      const { fields, status } = initial(Message.parse(message));
      const { id, channel, ...content } = fields;
      const inserted = sql.exec(
        `INSERT INTO messages (owner, id, channel, content, status) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (owner, id) DO NOTHING RETURNING id`,
        owner,
        id,
        channel,
        JSON.stringify(content),
        status,
      );
      return inserted.length === 1;
    },
    get(id) {
      return read(id)?.message;
    },
    apply(id, command, eventId) {
      return sql.transactionSync(() => {
        const stored = read(id);
        if (stored?.message.kind !== "ask") return undefined;
        const { message, responseKey } = stored;
        const step = transition({ state: message.status, responseKey }, command);
        if (step.outcome !== "applied") return step.outcome;

        let response = null;
        if (command.operation === "answer") {
          const checked = validateResponse(message.form, command.response);
          if (!checked.ok) throw new Error("response does not answer the form");
          response = JSON.stringify(checked.value);
        }
        sql.exec(
          `UPDATE messages SET status = ?, response = ?, response_key = ?
           WHERE owner = ? AND id = ?`,
          step.next.state,
          response,
          step.next.responseKey,
          owner,
          id,
        );
        const event = step.effects.find((effect) => effect.kind === "append_event");
        if (!event) throw new Error("applied transition has no event");
        appendEvent(sql, owner, eventId, {
          message_id: id,
          channel: message.channel,
          outcome: event.outcome,
        });
        return step.outcome;
      });
    },
    readEvents(cursor, max, filter) {
      return readEvents(sql, owner, cursor, max, filter);
    },
  };
}
