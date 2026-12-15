import { literal } from '../src/seed/sql.ts';
import { query } from './d1.ts';

/** Stops a script that would give a login to a name whose user was removed, which nobody is ever given again. */
export function refuseRemoved(username: string, where: '--local' | '--remote'): void {
    const removed = query(
        `SELECT username FROM user WHERE username = ${literal(username)} AND removed_at IS NOT NULL`,
        where,
    );
    if (removed.length > 0) {
        throw new Error(`${username} was removed, and a removed name is never used again: choose another`);
    }
}
