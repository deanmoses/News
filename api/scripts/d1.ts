import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// What the loading scripts share: reading a JSON file from the repo, and running statements against the local or the
// deployed database through Wrangler.

const API = path.resolve(import.meta.dirname, '..');
const ROOT = path.resolve(API, '..');

/** Which database a script writes to, from its one argument. */
export function target(): '--local' | '--remote' {
    const [flag, ...rest] = process.argv.slice(2);
    if ((flag !== '--local' && flag !== '--remote') || rest.length > 0) {
        throw new Error(`Usage: node ${path.relative(process.cwd(), process.argv[1] ?? '')} --local | --remote`);
    }
    return flag;
}

/** The JSON in a file named from the repo's root. */
export function readJson(file: string): unknown {
    return JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
}

/** Runs this checkout's Wrangler from api/. Its own output is not echoed, since it can show rows and addresses; what it says of a failure is. */
export function wrangler(args: readonly string[]): void {
    // npm finds this checkout's Wrangler wherever it was installed, and --no refuses to download one.
    execFileSync('npm', ['exec', '--no', '--', 'wrangler', ...args], {
        cwd: API,
        env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
        stdio: ['ignore', 'ignore', 'inherit'],
    });
}

/** Gives `use` a folder outside the repo for files that hold personal rows, and removes it afterwards. */
export function withScratch(use: (folder: string) => void): void {
    const scratch = mkdtempSync(path.join(tmpdir(), 'news-load-'));
    try {
        use(scratch);
    } finally {
        rmSync(scratch, { recursive: true });
    }
}

/** Runs the statements in order as one file, written outside the repo and removed afterwards. */
export function execute(statements: readonly string[], where: '--local' | '--remote'): void {
    withScratch((scratch) => {
        const file = path.join(scratch, 'load.sql');
        writeFileSync(file, statements.map((statement) => `${statement};\n`).join(''));
        wrangler(['d1', 'execute', 'DB', where, '--yes', `--file=${file}`]);
    });
    console.log(`Ran ${String(statements.length)} statements against the ${where.slice(2)} database`);
}
