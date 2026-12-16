import type { schema } from '../db';

// Whether a run is still going. Its row says so until the run records its end, and one that died without a word never
// does, so once a run has been silent for a while Cloudflare is asked.

/** How long a run may be silent before Cloudflare is asked about it. */
export const SILENT_MS = 10 * 60 * 1000;
/**
 * How long a run may go on before its silence is a failure. Scoring nine hundred items took eight minutes, and a run may
 * wait half an hour for its turn to group.
 */
const GOING_MS = 60 * 60 * 1000;

export type Row = typeof schema.run.$inferSelect;

/** How long ago a run started, in milliseconds. */
function ageOf(row: Row, now: Date): number {
    return now.getTime() - Date.parse(row.createdAt);
}

/** Whether a run is going by its row alone, which takes one that died without a word to be until its time is up. */
export function isGoing(row: Row, now: Date): boolean {
    return row.finishedAt === null && ageOf(row, now) < GOING_MS;
}

/** What Cloudflare says when a run is created while a deploy is replacing the Worker's code. */
const MID_DEPLOY = 'does not implement the method';

/**
 * What became of a run that has been silent for long enough to ask, as Cloudflare tells it. Null for any other, and for
 * one still going. A run can die before any of its code runs, as when a deploy lands while it starts, and then this is
 * the only account.
 */
export async function silentEnd(
    env: Pick<Env, 'PIPELINE'>,
    row: Row,
    now: Date,
): Promise<{ error: string | null } | null> {
    // A younger one may have its row and not yet its Workflow.
    if (row.finishedAt !== null || ageOf(row, now) < SILENT_MS) {
        return null;
    }
    try {
        const instance = await env.PIPELINE.get(row.instanceId);
        const { status, error } = await instance.status();
        if (status === 'complete') {
            return { error: null };
        }
        if (status !== 'errored' && status !== 'terminated') {
            return null;
        }
        const message = error?.message ?? `The run was ${status}`;
        return {
            error: message.includes(MID_DEPLOY) ? `${message} (a deploy landed as the run was starting)` : message,
        };
    } catch (error) {
        // Cloudflare failing to answer does not mean the run has ended, and to say so would let another start beside it.
        const isGone = /not.?found/iv.test(String(error)) || !isGoing(row, now);
        return isGone ? { error: 'The run did not finish, and Cloudflare no longer says why' } : null;
    }
}
