import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as schema from '../src/db/schema.ts';
import { withScratch, wrangler } from './d1.ts';

// Makes the local database a copy of production's: the sources, the preferences, the items with their scores and
// clusters, what the user has closed, the icons and the runs. It replaces what the local database held in those
// tables. Nothing is written to production, and no model is asked anything.
//
// The login tables are left as they are on both sides. A passkey is bound to the site's address, so production's
// would not work here. A user whose rows are copied becomes a user here if they are
// not one, with no login: `npm run session:local` or `npm run invite -- <name> --local` is the way in.
//
// Wrangler reaches production as whoever it is logged in as, or with CLOUDFLARE_API_TOKEN where there is no login.
// This checkout must hold every migration production has, or a row will not fit: merge main in first.
//
// Usage, from api/: node scripts/copy-production.ts

if (process.argv.length > 2) {
    throw new Error('Usage: node scripts/copy-production.ts');
}

/** The tables that say who may log in. */
const LOGIN = new Set(['user', 'passkey', 'invite', 'spent_challenge', 'access_token']);

const copied = Object.values(schema)
    .filter((value) => is(value, SQLiteTable))
    .filter((table) => !LOGIN.has(getTableName(table)));
const tables = copied.map((table) => getTableName(table));
/** The columns that name a user, each of whom has to be a user here too for the rows to be let in. */
const naming = copied.flatMap((table) =>
    Object.keys(getTableColumns(table))
        .filter((column) => column === 'username' || column === 'followed')
        .map((column) => ({ table: getTableName(table), column })),
);

// The dev server applies migrations as it starts, and a checkout that has never run it has no tables yet.
wrangler(['d1', 'migrations', 'apply', 'DB', '--local']);

withScratch((scratch) => {
    const exported = path.join(scratch, 'production.sql');
    wrangler([
        'd1',
        'export',
        'DB',
        '--remote',
        '--no-schema',
        `--output=${exported}`,
        ...tables.map((name) => `--table=${name}`),
    ]);
    const rows = readFileSync(exported, 'utf8');

    // One file, so that the local rows go and production's arrive together or not at all. The export puts a table
    // before the one it points at, which is why keys are checked only at the end.
    const load = path.join(scratch, 'load.sql');
    writeFileSync(
        load,
        [
            'PRAGMA defer_foreign_keys = on;',
            ...tables.map((name) => `DELETE FROM "${name}";`),
            rows,
            ...naming.map(
                ({ table, column }) =>
                    `INSERT OR IGNORE INTO "user" ("username") SELECT DISTINCT "${column}" FROM "${table}" WHERE "${column}" IS NOT NULL;`,
            ),
        ].join('\n'),
    );
    wrangler(['d1', 'execute', 'DB', '--local', '--yes', `--file=${load}`]);

    const count = rows.split('\n').filter((line) => line.startsWith('INSERT INTO ')).length;
    console.log(
        `Copied ${String(count)} rows in ${String(tables.length)} tables from production to the local database`,
    );
});
