import { createHash, randomBytes } from 'node:crypto';
import { insert } from '../src/seed/sql.ts';
import { execute } from './d1.ts';
import { LOCAL_WORKER } from './local.ts';
import { refuseRemoved } from './users.ts';

// Mints a one-time, 7-day invite link that lets a reader create a passkey, and prints it. Also how a reader who has
// lost every passkey gets back in. The name becomes a user if it is not one yet, unless it was
// a user's who was removed. The link is the only copy of its
// token: the database holds the token's hash.
//
// Usage: node scripts/invite.ts <name> (--local | --remote)

/** Where each database's Worker answers. */
const SITES = { '--local': LOCAL_WORKER, '--remote': 'https://news.deanmoses.com' } as const;

const [name = '', where, ...rest] = process.argv.slice(2);
if (!/^[a-z][0-9_a-z]*$/v.test(name) || (where !== '--local' && where !== '--remote') || rest.length > 0) {
    throw new Error(
        'Usage: node scripts/invite.ts <name> (--local | --remote), the name in lowercase letters and digits',
    );
}

refuseRemoved(name, where);
const token = randomBytes(32).toString('hex');
const tokenHash = createHash('sha256').update(token).digest('hex');
execute(
    [
        insert('user', { username: name }, 'ON CONFLICT (username) DO NOTHING'),
        insert('invite', {
            token_hash: tokenHash,
            username: name,
            expires_at: { raw: `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+7 days')` },
        }),
    ],
    where,
);
console.log(`${SITES[where]}/invite/${token}`);
