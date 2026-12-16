import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import * as valibot from 'valibot';
import { copyRenamed, fillRenamed, respell, rewriteRebuilds, SNAPSHOT, type Snapshot } from '../src/db/rebuild.ts';

// Rewrites the newest migration in place when drizzle-kit rebuilt a table that other tables point at, such as `source`,
// into the order D1 can run: see src/db/rebuild.ts. Run it right after `npm run db:generate`, with the reason the
// migration's `-- non-additive:` line gives; it leaves any other migration as it is.
//
// What cannot be seen from the schema is asked for: `--copy` fills a table that takes the place of another, `--fill` a
// column that does, in a table being rebuilt, and `--respell` changes a word in a column whose check has a new list of
// them. Each can be given more than once.
//
// Usage, from api/: node scripts/rebuild-migration.ts '<reason>' [--copy=<old table>:<new table>]
//     [--fill=<table>.<old column>:<new column>] [--respell=<table>.<column>:<old word>:<new word>]

const MIGRATIONS = path.resolve(import.meta.dirname, '../migrations');
const read = (file: string): string => readFileSync(path.join(MIGRATIONS, file), 'utf8');
const snapshot = (tag: string): Snapshot =>
    valibot.parse(SNAPSHOT, JSON.parse(read(`meta/${tag.split('_', 1)[0] ?? ''}_snapshot.json`)));

const JOURNAL = valibot.object({ entries: valibot.array(valibot.object({ tag: valibot.string() })) });
const journal = valibot.parse(JOURNAL, JSON.parse(read('meta/_journal.json')));
const [previous, newest] = journal.entries.slice(-2).map(({ tag }) => tag);
if (previous === undefined || newest === undefined) {
    throw new Error('There is no migration before the newest to compare it with.');
}
const file = `${newest}.sql`;
const migration = read(file);
const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
        copy: { type: 'string', multiple: true, default: [] },
        fill: { type: 'string', multiple: true, default: [] },
        respell: { type: 'string', multiple: true, default: [] },
    },
});
const reason = positionals.join(' ').trim();
// The reason goes only into the header, so a stand-in shows whether there is anything to rewrite.
const snapshots = [snapshot(previous), snapshot(newest)] as const;
const why = reason || 'none given';
const renames = new Map(values.copy.map((given) => parts(given, 2)));
const filled = copyRenamed(migration, ...snapshots, renames);
const rewritten = respelled(withFilled(rewriteRebuilds(filled, ...snapshots, why)));

if (rewritten === migration) {
    console.log(`${file} has nothing that needs rewriting; left as it is.`);
} else if (reason === '' && rewritten !== filled) {
    console.error(
        `${file} rebuilds a table in a way that needs rewriting. Say why, for its \`-- non-additive:\` line:\n` +
            `  npm run db:rebuild --workspace api -- 'rebuilds \`source\` to add a column with a check constraint, ` +
            `which SQLite cannot add to a table that exists. Every column and row is kept.'`,
    );
    process.exitCode = 1;
} else {
    writeFileSync(path.join(MIGRATIONS, file), rewritten);
    console.log(`Rewrote ${file}. Try it on a local database with rows in every table before pushing.`);
}

/** The parts of an option's value, of which there have to be `count`. */
function parts(given: string, count: 2): [string, string];
function parts(given: string, count: 3): [string, string, string];
function parts(given: string, count: number): string[] {
    const found = given.split(':');
    if (found.length !== count || found.includes('')) {
        throw new Error(`Not ${String(count)} parts with a colon between: ${given}`);
    }
    return found;
}

function withFilled(sql: string): string {
    return values.fill
        .map((given) => parts(given, 2))
        .reduce((text, [from, column]) => {
            const [table = '', old = ''] = from.split('.', 2);
            return fillRenamed(text, table, column, old, why);
        }, sql);
}

function respelled(sql: string): string {
    const columns = Map.groupBy(
        values.respell.map((given) => parts(given, 3)),
        ([column]) => column,
    );
    return [...columns].reduce((text, [column, words]) => {
        const [table = '', name = ''] = column.split('.', 2);
        return respell(text, table, name, new Map(words.map(([, old, word]) => [old, word])), why);
    }, sql);
}
