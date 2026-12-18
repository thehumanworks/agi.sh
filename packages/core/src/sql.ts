type Binding = string | number | null;
type Rows = Record<string, unknown>[];

export interface Sql {
  exec(statement: string, ...bindings: Binding[]): Rows;
  transactionSync<T>(run: () => T): T;
}

export function durableObjectSql(storage: {
  sql: { exec(statement: string, ...bindings: Binding[]): { toArray(): Rows } };
  transactionSync: Sql["transactionSync"];
}): Sql {
  return {
    exec: (statement, ...bindings) => storage.sql.exec(statement, ...bindings).toArray(),
    transactionSync: (run) => storage.transactionSync(run),
  };
}

export function nodeSql(database: {
  prepare(statement: string): { all(...bindings: Binding[]): Rows };
  exec(statement: string): void;
}): Sql {
  return {
    exec: (statement, ...bindings) => database.prepare(statement).all(...bindings),
    transactionSync(run) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = run();
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
