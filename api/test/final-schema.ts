import { DatabaseSync } from 'node:sqlite';

/**
 * The statements that make, at once, the empty database the migrations leave. Every test starts from a new database,
 * and replaying each migration took longer than most tests do. Runs in Node, for vitest.config.ts;
 * test/db/migrations.test.ts checks the answer against what the migrations make of D1.
 */
export function finalSchema(migrations: readonly { queries: string[] }[]): string[] {
    using database = new DatabaseSync(':memory:');
    for (const { queries } of migrations) {
        // As D1 does, so that a migration may drop a table that others point at and put another in its place.
        database.exec('BEGIN; PRAGMA defer_foreign_keys = on;');
        for (const query of queries) {
            database.exec(query);
        }
        database.exec('COMMIT');
    }
    const made = database
        .prepare(
            `SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
            ORDER BY type = 'table' DESC, rowid`,
        )
        .all()
        .map(({ type, name, sql }) => ({ type, name: String(name), sql: String(sql) }));
    for (const { type, name } of made) {
        if (type === 'table' && database.prepare(`SELECT 1 FROM "${name}" LIMIT 1`).get() !== undefined) {
            throw new Error(`A migration puts rows in ${name}, which the tests' database would lack`);
        }
    }
    return made.map(({ sql }) => sql);
}
