import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/** An in-memory SQLite database with the real migrations, behind the part of D1's API drizzle uses. */
export function createTestD1(migrations = ["0000_init", "0001_settings_and_mcp"]): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  for (const name of migrations) sqlite.exec(readFileSync(`drizzle/${name}.sql`, "utf8"));
  const statement = (sql: string, params: SQLInputValue[] = []) => {
    const all = async () => ({ results: sqlite.prepare(sql).all(...params), success: true, meta: {} });
    return {
      bind: (...values: SQLInputValue[]) => statement(sql, values),
      all,
      run: all,
      raw: async () => {
        const prepared = sqlite.prepare(sql);
        prepared.setReturnArrays(true);
        return prepared.all(...params);
      },
    };
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: ReturnType<typeof statement>[]) => {
      const results = [];
      for (const item of statements) results.push(await item.all());
      return results;
    },
  } as unknown as D1Database;
}
