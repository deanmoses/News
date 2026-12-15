import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as valibot from 'valibot';
import { fillOwners, fillTakenOver, rewriteRebuilds, SNAPSHOT, type Snapshot } from '../src/db/rebuild.ts';

// Rewrites the newest migration in place when drizzle-kit rebuilt a table that other tables point at, such as `source`,
// into the order D1 can run, and when it rebuilt one to add a `username`, so that the rows there go to the first user.
// It also fills a new table of the readers' that takes over columns of another, from that one: see src/db/rebuild.ts. Run it right after `npm run db:generate`, with the reason the
// migration's `-- non-additive:` line gives; it leaves any other migration as it is.
//
// Usage, from api/: node scripts/rebuild-migration.ts '<reason>'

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
const reason = process.argv.slice(2).join(' ').trim();
// The reason goes only into the header, so a stand-in shows whether there is anything to rewrite.
const snapshots = [snapshot(previous), snapshot(newest)] as const;
const why = reason || 'none given';
const filled = fillTakenOver(migration, ...snapshots);
const rewritten = fillOwners(rewriteRebuilds(filled, ...snapshots, why), ...snapshots, why);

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
