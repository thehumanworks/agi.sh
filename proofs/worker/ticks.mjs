import { EventsError } from "@modelcontextprotocol/server/ext/events";

export class TickLog {
  constructor(sql) {
    this.sql = sql;
    sql.exec("CREATE TABLE IF NOT EXISTS ticks (id INTEGER PRIMARY KEY, fired_at TEXT NOT NULL)");
    const [{ head }] = sql.exec("SELECT coalesce(max(id), 0) AS head FROM ticks");
    this.head = head;
  }

  fire(timestamp) {
    const [{ id }] = this.sql.exec(
      "INSERT INTO ticks (fired_at) VALUES (?) RETURNING id",
      timestamp,
    );
    this.head = id;
    return String(id);
  }

  read(cursor, maxEvents) {
    const { head } = this;
    if (cursor === null) return { events: [], cursor: String(head) };
    const from = Number(cursor);
    if (!Number.isSafeInteger(from) || from < 0 || from > head || String(from) !== cursor) {
      throw new EventsError("invalidParams", "Invalid demo cursor");
    }
    if (from === head) return { events: [], cursor };
    const rows = this.sql.exec(
      "SELECT id, fired_at FROM ticks WHERE id > ? ORDER BY id LIMIT ?",
      from,
      maxEvents,
    );
    const events = Array.from(rows, ({ id, fired_at }) => ({
      eventId: String(id),
      timestamp: fired_at,
      data: { id: String(id) },
    }));
    const last = events.at(-1).eventId;
    return { events, cursor: last, hasMore: Number(last) < head };
  }
}
