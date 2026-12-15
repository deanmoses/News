import { readFileSync } from 'node:fs';
import path from 'node:path';
import { insert } from '../src/seed/sql.ts';
import { wrangler } from './d1.ts';
import { refuseRemoved } from './users.ts';

// Prints a session cookie for the local Worker, signed with the secret in api/.dev.vars, so that a browser with no
// passkey for localhost can be logged in: a preview pane, or a script. It lasts a day. Set it from the browser's
// console on the local Worker, whose port `npm run dev --workspace api` prints, and load the page again:
//
//   document.cookie = '<what this prints>; Path=/; Secure';
//
// A browser keeps one cookie for every port of localhost, so logging in to one checkout's Worker replaces the session
// at another's, and logging out of one logs out of all. Worktrees copy the main checkout's secret, so the one cookie
// is good at each whose database has the user: to be two users at once, use two browsers.
//
// Local only: the deployed Worker's secret is kept nowhere but Cloudflare, so nothing here can sign for it. It is the
// cookie src/auth/passkeys.ts makes at login, built apart from it as test/session.ts is, since a script cannot import
// the Worker's modules.
//
// The name becomes a user of the local database if it is not one yet, since a session works only for a user.
//
// Usage: node scripts/session.ts <name>

const DAY_MS = 24 * 60 * 60 * 1000;

const [name = '', ...rest] = process.argv.slice(2);
if (!/^[a-z][0-9_a-z]*$/v.test(name) || rest.length > 0) {
    throw new Error('Usage: node scripts/session.ts <name>, the name in lowercase letters and digits');
}

const vars = readFileSync(path.resolve(import.meta.dirname, '../.dev.vars'), 'utf8');
const { secret = '' } = /^SESSION_SECRET=(?<secret>.+)$/mv.exec(vars)?.groups ?? {};
if (secret === '') {
    throw new Error('api/.dev.vars has no SESSION_SECRET');
}

refuseRemoved(name, '--local');
const user = insert('user', { username: name }, 'ON CONFLICT (username) DO NOTHING');
wrangler(['d1', 'execute', 'DB', '--local', '--yes', `--command=${user}`]);

const encoder = new TextEncoder();
const now = Date.now();
const body = Buffer.from(JSON.stringify({ name, iat: now, exp: now + DAY_MS })).toString('base64url');
const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
]);
const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, encoder.encode(body))).toString('base64url');
console.log(`__Host-session=${body}.${signature}`);
