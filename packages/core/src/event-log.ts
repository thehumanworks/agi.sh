import {
  ASK_RESOLVED,
  type AskResolvedArguments,
  type AskResolvedPayload,
  EventId,
} from "@agi/protocol";
import { type CursorError, decodeCursor, encodeCursor } from "./cursor.ts";
import type { Sql } from "./sql.ts";

export interface StoredEvent {
  position: number;
  id: string;
  payload: AskResolvedPayload;
}

export type EventPage =
  | { kind: "page"; events: StoredEvent[]; cursor: string }
  | { kind: "truncated"; cursor: string }
  | CursorError;

export function appendEvent(sql: Sql, owner: string, id: string, payload: AskResolvedPayload) {
  sql.exec(
    `INSERT INTO event_heads (owner, last_position) VALUES (?, 1)
     ON CONFLICT (owner) DO UPDATE SET last_position = last_position + 1`,
    owner,
  );
  sql.exec(
    `INSERT INTO events (owner, position, id, message_id, channel, outcome)
     SELECT owner, last_position, ?, ?, ?, ? FROM event_heads WHERE owner = ?`,
    EventId.parse(id),
    payload.message_id,
    payload.channel,
    payload.outcome,
    owner,
  );
}

export function readEvents(
  sql: Sql,
  owner: string,
  cursor: string | undefined,
  max: number,
  filter: AskResolvedArguments = {},
): EventPage {
  if (!Number.isSafeInteger(max) || max < 1) throw new RangeError("invalid event page size");
  const decoded = decodeCursor(cursor ?? encodeCursor(0));
  if (decoded.kind === "invalid_cursor") return decoded;
  const { position } = decoded;
  return sql.transactionSync(() => {
    const [head] = sql.exec(
      `SELECT last_position,
         coalesce((SELECT min(position) - 1 FROM events WHERE owner = event_heads.owner),
                  last_position) AS trimmed_to
       FROM event_heads WHERE owner = ?`,
      owner,
    );
    const lastPosition = Number(head?.last_position ?? 0);
    const trimmedTo = Number(head?.trimmed_to ?? 0);
    if (position > lastPosition) return { kind: "invalid_cursor" };
    if (position < trimmedTo) return { kind: "truncated", cursor: encodeCursor(trimmedTo) };
    if (position === lastPosition)
      return { kind: "page", events: [], cursor: encodeCursor(position) };

    const conditions = ["owner = ?", "position > ?"];
    const bindings = [owner, position];
    if (filter.channel !== undefined) {
      conditions.push("channel = ?");
      bindings.push(filter.channel);
    }
    if (filter.message_id !== undefined) {
      conditions.push("message_id = ?");
      bindings.push(filter.message_id);
    }
    const events = sql
      .exec(
        `SELECT position, id, message_id, channel, outcome FROM events
         WHERE ${conditions.join(" AND ")} ORDER BY position LIMIT ?`,
        ...bindings,
        max,
      )
      .map(({ position, id, ...payload }) => ({
        position: Number(position),
        id: EventId.parse(id),
        payload: ASK_RESOLVED.payload.parse(payload),
      }));
    return { kind: "page", events, cursor: encodeCursor(events.at(-1)?.position ?? lastPosition) };
  });
}
