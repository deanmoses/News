import * as valibot from 'valibot';
import { readRuns } from '../../pipeline/runs';
import { tool } from '../tool';

/** How many runs it answers: enough to tell a feed that failed once from one that keeps failing. */
const RUNS = 3;

export const getStatus = tool({
    name: 'get_status',
    title: 'Check how the news is running',
    description:
        'How the daily collection is going: who is signed in, the latest runs, newest first, with what each collected and what went wrong in it, and whether a scheduled run was missed. Use it when asked if all is well or why something is missing.',
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }) => {
        const { runs, missed } = await readRuns(env, new Date());
        return { signedInAs: actor.reader, missedRunDueAt: missed, latestRuns: runs.slice(0, RUNS) };
    },
});
