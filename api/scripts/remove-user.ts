import { removal } from '../src/auth/removal.ts';
import { execute, query } from './d1.ts';

// Removes a user, for good: they are logged out everywhere at once, the apps they connected stop working, and their
// passkeys, invites and access tokens are deleted. What they changed in the settings stays, under their name, which
// nobody can be given again. Someone removed by mistake comes back under another name.
//
// Usage: node scripts/remove-user.ts <name> (--local | --remote)

const [name = '', where, ...rest] = process.argv.slice(2);
if (!/^[a-z][0-9_a-z]*$/v.test(name) || (where !== '--local' && where !== '--remote') || rest.length > 0) {
    throw new Error(
        'Usage: node scripts/remove-user.ts <name> (--local | --remote), the name in lowercase letters and digits',
    );
}

const users = query('SELECT username FROM user WHERE removed_at IS NULL', where).map(({ username }) => username);
if (!users.includes(name)) {
    throw new Error(`The ${where.slice(2)} database has no user ${name}`);
}
if (users.length === 1) {
    throw new Error(`${name} is the only user, and nobody could log in without them: invite another first`);
}
execute(removal(name), where);
console.log(`${name} is removed and logged out everywhere`);
