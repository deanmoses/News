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
        const off = statements[create - 1] === 'PRAGMA foreign_keys=OFF;' ? 1 : 0;
        const on = statements[create + 4] === 'PRAGMA foreign_keys=ON;' ? 1 : 0;
        statements.splice(
            create - off,
            4 + off + on,
            `CREATE TABLE \`__old_${table}\` AS SELECT * FROM \`${table}\`;`,
            drop,
            (statements[create] ?? '').replace(`\`__new_${table}\``, () => `\`${table}\``),
            `INSERT INTO \`${table}\`(${kept}) SELECT ${kept} FROM \`__old_${table}\`;`,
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
    const cases = [...words].map(([old, word]) => `WHEN '${old}' THEN '${word}'`).join(' ');
    return copiedAs(migration, table, column, `CASE "${column}" ${cases} ELSE "${column}" END`, reason);
}

/**
 * The migration with the new `column` of `table` filled from the `old` one as the table is rebuilt, for a column that takes
 * the place of another. The old one stays for the Worker that is still running, and a later migration drops it. Headed
 * as `respell` does.
 */
export function fillRenamed(migration: string, table: string, column: string, old: string, reason: string): string {
    return copiedAs(migration, table, column, `"${old}"`, reason);
}

/** The migration with `column` given the value of `expression`, over the old row, as `table` is rebuilt. */
function copiedAs(migration: string, table: string, column: string, expression: string, reason: string): string {
    const copy = `INSERT INTO \`__new_${table}\`(`;
    const lines = migration.split('\n');
    const at = lines.findIndex((line) => line.startsWith(copy));
    const [into, from] = (lines[at] ?? '').split(') SELECT ', 2);
    if (into === undefined || from?.split(/, | FROM /v).includes(`"${column}"`) !== true) {
        throw new Error(`The migration does not rebuild \`${table}\` with its \`${column}\`.`);
    }
    lines[at] = `${into}) SELECT ${from.replace(`"${column}"`, () => expression)}`;
    const rewritten = lines.join('\n');
    return rewritten.startsWith('-- non-additive: ') ? rewritten : `-- non-additive: ${reason}\n${rewritten}`;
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
