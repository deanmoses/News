import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

/** Every table and index there is, but for those D1 and SQLite keep for themselves. */
async function made(): Promise<unknown[]> {
    const { results } = await env.DB.prepare(
        `SELECT type, name, tbl_name, sql FROM sqlite_schema
        WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND tbl_name <> 'd1_migrations'
        ORDER BY type, name`,
    ).all();
    return results;
}

describe('the migrations', () => {
    it('make in D1 the database that every other test starts from', async () => {
        const tested = await made();
        await reset();
        await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

        expect(tested).not.toStrictEqual([]);
        await expect(made()).resolves.toStrictEqual(tested);
    });
});
