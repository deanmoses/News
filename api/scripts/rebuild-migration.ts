import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as valibot from 'valibot';
import { rewriteRebuilds, SNAPSHOT, type Snapshot } from '../src/db/rebuild.ts';

// Rewrites the newest migration in place when drizzle-kit rebuilt a table that other tables point at, such as `source`,
// into the order D1 can run: see src/db/rebuild.ts. Run it right after `npm run db:generate`, with the reason the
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
const rewritten = rewriteRebuilds(migration, snapshot(previous), snapshot(newest), reason || 'none given');

if (rewritten === migration) {
    console.log(`${file} has no drizzle-kit rebuild of a table that others point at; left as it is.`);
} else if (reason === '') {
    console.error(
        `${file} rebuilds a table that others point at. Say why, for its \`-- non-additive:\` line:\n` +
            `  npm run db:rebuild --workspace api -- 'rebuilds \`source\` to add a column with a check constraint, ` +
            `which SQLite cannot add to a table that exists. Every column and row is kept.'`,
    );
    process.exitCode = 1;
} else {
    writeFileSync(path.join(MIGRATIONS, file), rewritten);
    console.log(`Rewrote ${file}. Try it on a local database with rows in every table before pushing.`);
}
