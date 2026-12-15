import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Where this checkout serves the app locally. Each worktree has ports of its own, so that several can serve at once.
// They are written down in one place, LOCAL_ORIGINS in api/.dev.vars, which scripts/worktree-setup.sh sets; the dev
// servers and every script that talks to one read them from here.
//
// Run by itself, it prints the port of the Worker, for the scripts in package.json.

const VARS = path.resolve(import.meta.dirname, '../.dev.vars');

/** The main checkout's, and what is assumed where there is no api/.dev.vars, as in CI. */
const MAIN = 'http://localhost:8787,http://localhost:5173';

const held = existsSync(VARS)
    ? /^LOCAL_ORIGINS=(?<origins>.+)$/mv.exec(readFileSync(VARS, 'utf8'))?.groups?.['origins']
    : undefined;
const [worker = '', vite = ''] = (held ?? MAIN).split(',', 2);

/** The origin `npm run dev --workspace api` serves at: the Worker with the built app. */
export const LOCAL_WORKER = new URL(worker).origin;

/** The port `npm run dev --workspace web` serves at: the app with hot reloading. */
export const VITE_PORT = Number(new URL(vite).port);

if (process.argv[1] === import.meta.filename) {
    console.log(new URL(worker).port);
}
