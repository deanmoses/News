import type { Trial } from '@news/shared';
import type { schema } from '../db';

/** How long a trial's scoring gets before its silence is a failure. */
const GRACE_MS = 60 * 60 * 1000;

/** How a trial stands at `now`, by what its row says of its scoring. */
export function stateOf(
    row: Pick<typeof schema.trial.$inferSelect, 'createdAt' | 'finishedAt' | 'error'>,
    now: Date,
): Trial['state'] {
    if (row.finishedAt === null) {
        return now.getTime() - Date.parse(row.createdAt) < GRACE_MS ? 'scoring' : 'failed';
    }
    return row.error === null ? 'ready' : 'failed';
}
