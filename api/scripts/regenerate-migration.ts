import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as valibot from 'valibot';

// Makes this checkout's own migrations again on top of main's. Each drizzle-kit snapshot names the one before it, so
// when another session pushes a migration first, this one's no longer follows main's newest: `git pull --rebase` stops
// on a conflict in meta/_journal.json, or lint finds the snapshots forked. Settle schema.ts first, then run this. It
// deletes every migration main lacks, with its snapshot, puts back main's journal and runs `drizzle-kit generate`, which
// writes one migration from main's newest snapshot to schema.ts.
//
// Usage, from api/: node scripts/regenerate-migration.ts [main's ref, default origin/main]

const MIGRATIONS = path.resolve(import.meta.dirname, '../migrations');
const JOURNAL_FILE = path.join(MIGRATIONS, 'meta/_journal.json');
const JOURNAL = valibot.object({ entries: valibot.array(valibot.object({ tag: valibot.string() })) });

const main = process.argv[2] ?? 'origin/main';
const git = (...args: string[]): string => execFileSync('git', args, { cwd: MIGRATIONS, encoding: 'utf8' });

const mainJournal = git('show', `${main}:api/migrations/meta/_journal.json`);
const mainTags = new Set(valibot.parse(JOURNAL, JSON.parse(mainJournal)).entries.map(({ tag }) => tag));
const missing = [...mainTags].filter((tag) => !existsSync(path.join(MIGRATIONS, `${tag}.sql`)));
if (missing.length > 0) {
    throw new Error(`This checkout lacks main's ${missing.join(', ')}: merge or rebase onto ${main} first.`);
}

const own = readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql'))
    .map((file) => file.slice(0, -'.sql'.length))
    .filter((tag) => !mainTags.has(tag));
if (own.length === 0) {
    console.log(`Every migration here is on ${main}; nothing to make again.`);
} else {
    regenerate(own);
}

/** Deletes the migrations of these tags, puts back main's journal and has drizzle-kit write them again as one. */
function regenerate(tags: string[]): void {
    const nonAdditive = /^--\s*non-additive:\s*(\S.*)$/imv;
    const reasons: string[] = [];
    let filled = false;
    for (const tag of tags) {
        const file = path.join(MIGRATIONS, `${tag}.sql`);
        const sql = readFileSync(file, 'utf8');
        const reason = nonAdditive.exec(sql)?.[1];
        if (reason !== undefined) reasons.push(reason.trim());
        else if (/^INSERT INTO /mv.test(sql)) filled = true;
        rmSync(file);
        rmSync(path.join(MIGRATIONS, `meta/${tag.split('_', 1)[0] ?? ''}_snapshot.json`), { force: true });
        console.log(`Deleted ${tag}.`);
    }
    writeFileSync(JOURNAL_FILE, mainJournal);

    execFileSync('npm', ['exec', '--no', '--', 'drizzle-kit', 'generate'], {
        cwd: path.dirname(MIGRATIONS),
        stdio: 'inherit',
    });

    if (filled) {
        console.log(
            'A deleted migration filled a new table. Run npm run db:rebuild --workspace api, with its --copy again.',
        );
    }
    for (const reason of reasons) {
        console.log(
            `A deleted migration was non-additive: ${reason}\n` +
                `If it rebuilt a table others point at, copied one, filled a column or respelled a word, run, with any --copy, --fill and --respell again: npm run db:rebuild --workspace api -- '${reason}'\n` +
                `Otherwise head the new migration with: -- non-additive: ${reason}`,
        );
    }
    console.log(
        'The local database applied the old migration under its old name, so it will not take the new one: delete ' +
            'api/.wrangler/state and run scripts/worktree-setup.sh, or run npm run db:copy-production --workspace api.',
    );
}
