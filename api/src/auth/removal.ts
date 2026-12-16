import { NOW_SQL, literal } from '../seed/sql.ts';

/**
 * Takes a user's login away for good, as statements for api/scripts/remove-user.ts to run. Marking the user comes
 * first and is what locks them out: each request asks whether whoever makes it is still a user, which ends their sessions
 * and the apps they connected. The rest removes the passkeys, invites and access tokens that are no use now.
 */
export function removal(username: string): string[] {
    const name = literal(username);
    return [
        `UPDATE user SET removed_at = ${NOW_SQL.raw}, updated_at = ${NOW_SQL.raw} WHERE username = ${name} AND removed_at IS NULL`,
        ...['passkey', 'invite', 'access_token'].map((table) => `DELETE FROM ${table} WHERE username = ${name}`),
    ];
}
