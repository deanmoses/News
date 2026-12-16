import { markOf } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { checkCost } from '../../pipeline/check-cost';
import { readRuns } from '../../pipeline/health';
import { tool } from '../tool';

/** How many runs it answers: enough to tell a feed that failed once from one that keeps failing. */
const RUNS = 3;

export const getStatus = tool({
    name: 'get_status',
    title: 'Check how the news is running',
    description:
        'How the collection of news for the person is going: who is signed in, their latest runs, newest first, with what each collected and what went wrong in it, and whether a scheduled run was missed. A run whose state is warning did finish, with the part missing that it names: say it as that, not as a failure. A failed one did not finish. checkNow is what check_now would cost, scoring only what is new to the person or everything they could be shown again. Use it when asked if all is well, or why nothing has come from a source; for one item, use find_items.',
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }) => {
        const now = new Date();
        const [{ runs, missed }, { cents, everythingAgainCents }] = await Promise.all([
            readRuns(env, actor.username, now),
            checkCost(orm(env.DB), actor.username, now),
        ]);
        return {
            signedInAs: actor.username,
            checkNow: { costInCents: cents, everythingAgainCostInCents: everythingAgainCents },
            missedRunDueAt: missed,
            latestRuns: runs.slice(0, RUNS).map((run) => ({ ...run, state: markOf(run) })),
        };
    },
});
