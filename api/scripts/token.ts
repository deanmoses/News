import { createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { insert, literal } from '../src/seed/sql.ts';
import { execute, query } from './d1.ts';
import { refuseRemoved } from './users.ts';

// Makes an access token for a user and prints it, revokes one, or lists them. A token lets something that is not a
// browser act as the user: it is sent as `Authorization: Bearer <token>`. What is printed is the only copy, since the
// database holds its hash; keep it where secrets are kept, never in the repo. The name becomes a user if it is not one
// yet.
//
// A user's tokens are told apart by what each is for. Making one for a purpose that has one replaces it, which is how
// a token is changed for a new one.
//
// Usage: node scripts/token.ts <user> <purpose> (--local | --remote) [--read] [--days=<count>]
//        node scripts/token.ts <user> <purpose> (--local | --remote) --revoke
//        node scripts/token.ts (--local | --remote) --list
//   --read    the token asks for anything and changes nothing; without it, it does whatever the user could.
//   --days    it stops working after so many days; without it, it works until it is revoked.
//   --list    every token: whose, what for, what it may do, when it stops and when it was last used, to the hour.

const USAGE = `Usage: node scripts/token.ts <user> <purpose> (--local | --remote) [--read] [--days=<count>]
       node scripts/token.ts <user> <purpose> (--local | --remote) --revoke
       node scripts/token.ts (--local | --remote) --list
The user and the purpose are in lowercase letters, digits and hyphens.`;

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        local: { type: 'boolean', default: false },
        remote: { type: 'boolean', default: false },
        read: { type: 'boolean', default: false },
        revoke: { type: 'boolean', default: false },
        list: { type: 'boolean', default: false },
        days: { type: 'string' },
    },
});
const [user = '', purpose = '', ...rest] = positionals;
const narrows = values.read || values.days !== undefined;
const names = /^[a-z][0-9_a-z]*$/v.test(user) && /^[a-z][\-0-9a-z]*$/v.test(purpose) && rest.length === 0;
if (
    values.local === values.remote ||
    (values.days !== undefined && !/^[1-9]\d*$/v.test(values.days)) ||
    (values.list ? positionals.length > 0 || values.revoke || narrows : !names || (values.revoke && narrows))
) {
    throw new Error(USAGE);
}
const where = values.local ? '--local' : '--remote';
const mine = `username = ${literal(user)} AND name = ${literal(purpose)}`;

if (values.list) {
    const tokens = query(
        `SELECT username AS user, name AS purpose, scope, coalesce(expires_at, 'never') AS stops, coalesce(last_used_at, 'never') AS used, created_at AS made FROM access_token ORDER BY username, name`,
        where,
    );
    if (tokens.length > 0) {
        console.table(tokens);
    } else {
        console.log('No tokens');
    }
} else if (values.revoke) {
    execute([`DELETE FROM access_token WHERE ${mine}`], where);
    console.log(`${user} has no token for ${purpose} now`);
} else {
    refuseRemoved(user, where);
    const token = `news_${randomBytes(32).toString('hex')}`;
    execute(
        [
            insert('user', { username: user }, 'ON CONFLICT (username) DO NOTHING'),
            `DELETE FROM access_token WHERE ${mine}`,
            insert('access_token', {
                token_hash: createHash('sha256').update(token).digest('hex'),
                username: user,
                name: purpose,
                scope: values.read ? 'read' : 'full',
                expires_at:
                    values.days === undefined
                        ? null
                        : { raw: `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+${values.days} days')` },
            }),
        ],
        where,
    );
    console.log(token);
}
