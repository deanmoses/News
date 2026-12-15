import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as valibot from 'valibot';

// What the scripts share: reading a JSON file from the repo, and reading from and writing to the local or the deployed
// database through Wrangler.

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

/** What `wrangler d1 execute --json` prints for one statement. */
const ANSWER = valibot.tuple([
    valibot.object({ results: valibot.array(valibot.record(valibot.string(), valibot.unknown())) }),
]);

/**
 * Runs this checkout's Wrangler from api/ and answers what it printed. That is not echoed, since it can show rows and
 * addresses; what it says of a failure is.
 */
function wranglerOutput(args: readonly string[]): string {
    // npm finds this checkout's Wrangler wherever it was installed, and --no refuses to download one.
    return execFileSync('npm', ['exec', '--no', '--', 'wrangler', ...args], {
        cwd: API,
        env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
    });
}

/** Runs this checkout's Wrangler from api/, for what it does and not what it prints. */
export function wrangler(args: readonly string[]): void {
    wranglerOutput(args);
}

/** The rows one statement reads from the local or the deployed database. */
export function query(statement: string, where: '--local' | '--remote'): Record<string, unknown>[] {
    const printed = wranglerOutput(['d1', 'execute', 'DB', where, '--json', `--command=${statement}`]);
    const [{ results }] = valibot.parse(ANSWER, JSON.parse(printed));
    return results;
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
