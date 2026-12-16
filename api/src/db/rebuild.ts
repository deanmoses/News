// Rewrites drizzle-kit's rebuild of a table that other tables point at into one D1 can run. `npm run db:rebuild` runs it
// over the newest migration; it is here, apart from that script, so a test can run it.
//
// To change a table's checks drizzle-kit makes `__new_<table>`, copies the rows into it, drops the table and renames the
// new one into its place, between `PRAGMA foreign_keys=OFF` and `=ON`. D1 runs a migration in one transaction, where
// that pragma does nothing, so the drop leaves every row that points at the table pointing at nothing, and a rename does
// not mend that: only rows going into a table of that name do. So the rows wait in `__old_<table>` while the table is
// dropped and made again under its own name, and go back in under their own ids, with the foreign key check put off to
// the end of the transaction by `PRAGMA defer_foreign_keys`.

import * as valibot from 'valibot';

const BREAKPOINT = '--> statement-breakpoint';

/** The part of a drizzle-kit snapshot (`migrations/meta/*_snapshot.json`) the rewrite reads. */
export const SNAPSHOT = valibot.object({
    tables: valibot.record(
        valibot.string(),
        valibot.object({
            columns: valibot.record(valibot.string(), valibot.unknown()),
            foreignKeys: valibot.record(
                valibot.string(),
                valibot.object({
                    tableFrom: valibot.string(),
                    tableTo: valibot.string(),
                    columnsFrom: valibot.array(valibot.string()),
                    columnsTo: valibot.array(valibot.string()),
                    onDelete: valibot.string(),
                }),
            ),
        }),
    ),
});
export type Snapshot = valibot.InferOutput<typeof SNAPSHOT>;

/** Whose the rows are that were there before rows had a `username`: the first user's, who was then the only one. */
const FIRST_USER = `(SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1)`;

/**
 * The migration with each rebuild of a table others point at reordered, headed by `-- non-additive: <reason>`, or the
 * migration unchanged when it has none. `before` is the snapshot of the migration before it, `after` its own.
 */
export function rewriteRebuilds(migration: string, before: Snapshot, after: Snapshot, reason: string): string {
    const pointers = pointersByTable(after);
    const statements = migration.split(BREAKPOINT).map((piece, index) => (index === 0 ? piece : piece.slice(1)));
    const rebuilt: string[] = [];

    for (const table of pointers.keys()) {
        const create = statements.findIndex((statement) => statement.startsWith(`CREATE TABLE \`__new_${table}\` (`));
        if (create === -1) {
            continue;
        }
        const dangerous = (pointers.get(table) ?? []).filter(({ onDelete }) => onDelete !== 'no action');
        if (dangerous.length > 0) {
            const names = dangerous.map(({ tableFrom, onDelete }) => `\`${tableFrom}\` (on delete ${onDelete})`);
            throw new Error(
                `The migration rebuilds \`${table}\`, and dropping it would change every row of ${names.join(', ')} ` +
                    `that points at it. Give a new column its rule in the code that writes it instead.`,
            );
        }
        const oldColumns = Object.keys(before.tables[table]?.columns ?? {});
        const insert = statements[create + 1] ?? '';
        const drop = statements[create + 2];
        const rename = statements[create + 3];
        const columns = /^INSERT INTO `__new_\w+`\((?<list>[^\)]*)\) SELECT /v.exec(insert)?.groups?.['list'];
        if (
            columns === undefined ||
            drop !== `DROP TABLE \`${table}\`;` ||
            rename !== `ALTER TABLE \`__new_${table}\` RENAME TO \`${table}\`;`
        ) {
            throw new Error(`The rebuild of \`${table}\` is not the one drizzle-kit writes; rewrite it by hand.`);
        }
        const kept = columns
            .split(', ')
            .filter((column) => oldColumns.includes(column.slice(1, -1)))
            .join(', ');
        // A table that gains users has its rows given to the first user, as fillOwners() gives those of other tables.
        const isOwned = columns.split(', ').includes('"username"') && !oldColumns.includes('username');
        const into = isOwned ? `"username", ${kept}` : kept;
        const from = isOwned ? `${FIRST_USER}, ${kept}` : kept;
        const off = statements[create - 1] === 'PRAGMA foreign_keys=OFF;' ? 1 : 0;
        const on = statements[create + 4] === 'PRAGMA foreign_keys=ON;' ? 1 : 0;
        statements.splice(
            create - off,
            4 + off + on,
            `CREATE TABLE \`__old_${table}\` AS SELECT * FROM \`${table}\`;`,
            drop,
            (statements[create] ?? '').replace(`\`__new_${table}\``, () => `\`${table}\``),
            `INSERT INTO \`${table}\`(${into}) SELECT ${from} FROM \`__old_${table}\`;`,
            `DROP TABLE \`__old_${table}\`;`,
        );
        rebuilt.push(table);
    }

    if (rebuilt.length === 0) {
        return migration;
    }
    return [header(rebuilt, pointers, reason), ...statements].join(`${BREAKPOINT}\n`);
}

/**
 * The migration with the rows of each table it rebuilds to add a `username` given to the first user, headed by
 * `-- non-additive: <reason>` unless it is already, or the migration unchanged when it adds none. drizzle-kit copies
 * the new column from the old table, which has none, and SQLite can take the quoted name of a column that is not there
 * for text: every row would then belong to someone called `username`. With no user to give rows to, the copy fails.
 */
export function fillOwners(migration: string, before: Snapshot, after: Snapshot, reason: string): string {
    let filled = migration;
    for (const [table, { columns }] of Object.entries(after.tables)) {
        const old = before.tables[table];
        if (old === undefined || !('username' in columns) || 'username' in old.columns) {
            continue;
        }
        if (migration.includes(`ALTER TABLE \`${table}\` ADD \`username\` text NOT NULL`)) {
            throw new Error(
                `SQLite cannot add a \`username\` that must be filled to \`${table}\`, which may have rows. ` +
                    `Give the table usernameCheck() in schema.ts, so that drizzle-kit rebuilds it, and generate again.`,
            );
        }
        filled = filled
            .split('\n')
            .map((line) => {
                const [into = '', from] = line.split(') SELECT ', 2);
                return from !== undefined && into.startsWith(`INSERT INTO \`__new_${table}\`(`)
                    ? `${into}) SELECT ${from.replace('"username"', () => FIRST_USER)}`
                    : line;
            })
            .join('\n');
    }
    return filled === migration || filled.startsWith('-- non-additive: ')
        ? filled
        : `-- non-additive: ${reason}\n${filled}`;
}

/** The columns every table has, which say nothing of where a new table's rows come from. */
const TIMESTAMPS = new Set(['created_at', 'updated_at']);

/**
 * The migration with each new table that takes over columns of the table it points at filled from them, for the first
 * user, or the migration unchanged when it makes none. Such a table has a `username`, a key to one other table, and
 * besides those only columns that table has too, as `follow` has of `source`. With no user there is nobody's row to
 * write, and none is. The old columns stay for the Worker that is still running, so this only adds.
 */
export function fillTakenOver(migration: string, before: Snapshot, after: Snapshot): string {
    const fills: string[] = [];
    for (const [table, { columns, foreignKeys }] of Object.entries(after.tables)) {
        const [key, another] = Object.values(foreignKeys).filter(({ tableTo }) => tableTo !== 'user');
        const [pointer] = key?.columnsFrom ?? [];
        const [pointed] = key?.columnsTo ?? [];
        if (
            before.tables[table] !== undefined ||
            !('username' in columns) ||
            key === undefined ||
            another !== undefined ||
            pointer === undefined ||
            pointed === undefined
        ) {
            continue;
        }
        const old = before.tables[key.tableTo]?.columns ?? {};
        const taken = Object.keys(columns).filter(
            (column) => column !== 'username' && column !== pointer && !TIMESTAMPS.has(column),
        );
        if (taken.length === 0 || taken.some((column) => old[column] === undefined)) {
            continue;
        }
        const into = ['username', pointer, ...taken].map((column) => `"${column}"`).join(', ');
        const from = [pointed, ...taken].map((column) => `"${column}"`).join(', ');
        fills.push(
            `INSERT INTO \`${table}\`(${into}) SELECT ${FIRST_USER}, ${from} FROM \`${key.tableTo}\` ` +
                `WHERE ${FIRST_USER} IS NOT NULL;`,
        );
    }
    return [migration, ...fills].join(`${BREAKPOINT}\n`);
}

/**
 * The migration with the rows of each table of `renames` copied into the new table it names, under their own ids, in the
 * columns both have. The old table stays for the Worker that is still running, so this only adds: a later migration
 * drops it. `before` is the snapshot of the migration before it, `after` its own.
 */
export function copyRenamed(
    migration: string,
    before: Snapshot,
    after: Snapshot,
    renames: ReadonlyMap<string, string>,
): string {
    const copies = [...renames].map(([old, table]) => {
        const from = before.tables[old]?.columns;
        const into = after.tables[table]?.columns;
        if (from === undefined || into === undefined || before.tables[table] !== undefined) {
            throw new Error(`The migration does not make \`${table}\` beside a \`${old}\` that was there.`);
        }
        const columns = Object.keys(into)
            .filter((column) => Object.hasOwn(from, column))
            .map((column) => `"${column}"`)
            .join(', ');
        return `INSERT INTO \`${table}\`(${columns}) SELECT ${columns} FROM \`${old}\`;`;
    });
    return [migration, ...copies].join(`${BREAKPOINT}\n`);
}

/**
 * The migration with the values of `column` that `words` names respelled as `table` is rebuilt, for a new list of words
 * in its check. Headed by `-- non-additive: <reason>` unless it is already.
 */
export function respell(
    migration: string,
    table: string,
    column: string,
    words: ReadonlyMap<string, string>,
    reason: string,
): string {
    const copy = `INSERT INTO \`__new_${table}\`(`;
    const cases = [...words].map(([old, word]) => `WHEN '${old}' THEN '${word}'`).join(' ');
    const lines = migration.split('\n');
    const at = lines.findIndex((line) => line.startsWith(copy));
    const [into, from] = (lines[at] ?? '').split(') SELECT ', 2);
    if (into === undefined || from?.split(/, | FROM /v).includes(`"${column}"`) !== true) {
        throw new Error(`The migration does not rebuild \`${table}\` with its \`${column}\`.`);
    }
    lines[at] =
        `${into}) SELECT ${from.replace(`"${column}"`, () => `CASE "${column}" ${cases} ELSE "${column}" END`)}`;
    const respelled = lines.join('\n');
    return respelled.startsWith('-- non-additive: ') ? respelled : `-- non-additive: ${reason}\n${respelled}`;
}

/** Every table others point at, with the foreign keys pointing at it. */
function pointersByTable(snapshot: Snapshot): Map<string, Snapshot['tables'][string]['foreignKeys'][string][]> {
    const pointers = new Map<string, Snapshot['tables'][string]['foreignKeys'][string][]>();
    for (const table of Object.values(snapshot.tables)) {
        for (const key of Object.values(table.foreignKeys)) {
            pointers.set(key.tableTo, [...(pointers.get(key.tableTo) ?? []), key]);
        }
    }
    return pointers;
}

function header(tables: readonly string[], pointers: ReturnType<typeof pointersByTable>, reason: string): string {
    const quoted = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(' and ');
    const each = tables
        .map((table) => {
            const from = [...new Set((pointers.get(table) ?? []).map(({ tableFrom }) => tableFrom))];
            return `${quoted(from)} ${from.length === 1 ? 'points' : 'point'} at \`${table}\``;
        })
        .join(', ');
    const old = quoted(tables.map((table) => `__old_${table}`));
    const comment = wrap(
        `Written by drizzle-kit, with the rebuild of ${quoted(tables)} reordered by \`npm run db:rebuild\` as the ` +
            `migration ending \`_violet_impossible_man.sql\` explains: ${each}, so the rows wait in ${old} while the ` +
            `table is dropped and made again under its own name, and go back in under their own ids, with the foreign ` +
            `key check put off to the end.`,
    );
    return [`-- non-additive: ${reason}`, '--', ...comment, 'PRAGMA defer_foreign_keys = on;'].join('\n');
}

/** Comment lines of at most 120 characters. */
function wrap(text: string): string[] {
    const lines: string[] = [];
    let line = '--';
    for (const word of text.split(' ')) {
        if (line.length + 1 + word.length > 120) {
            lines.push(line);
            line = '--';
        }
        line += ` ${word}`;
    }
    return [...lines, line];
}
