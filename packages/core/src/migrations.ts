import type { Sql } from "./sql.ts";

const migrations = [
  (sql: Sql) => {
    sql.exec(`CREATE TABLE messages (
      owner TEXT NOT NULL,
      id TEXT NOT NULL,
      channel TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT CHECK (status IN ('open', 'answered', 'expired', 'cancelled')),
      response TEXT,
      response_key TEXT,
      PRIMARY KEY (owner, id),
      CHECK ((status IS 'answered') = (response IS NOT NULL)),
      CHECK ((status IS 'answered') = (response_key IS NOT NULL))
    ) STRICT`);
  },
];

export function migrate(sql: Sql): void {
  sql.transactionSync(() => {
    sql.exec("CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY)");
    const [row] = sql.exec("SELECT coalesce(max(version), 0) AS version FROM migrations");
    const version = row?.version;
    if (typeof version !== "number" || version > migrations.length) {
      throw new Error("unsupported schema version");
    }
    for (const [index, apply] of migrations.entries()) {
      if (index < version) continue;
      apply(sql);
      sql.exec("INSERT INTO migrations (version) VALUES (?)", index + 1);
    }
  });
}
