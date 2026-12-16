import { markOf } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { checkCost } from '../../pipeline/check-cost';
import { readRuns } from '../../pipeline/health';
import { tool } from '../tool';

/** How many runs it answers. */
const RUNS = 3;

export const getStatus = tool({
    name: 'get_status',
    title: 'Check how the news is running',
    description:
        'How the collection of news for the person is going: who is signed in, which of their sources are in trouble, their latest runs, newest first, with what each brought and what went wrong in it, and whether a scheduled run was missed. A source in trouble has given no answer for days, or Apple Podcasts has not about a podcast: it is tried again by itself, and one that keeps failing may have moved or gone. A run whose state is warning did finish, with the part missing that it names: say it as that, not as a failure. A failed one did not finish, or could score nothing. checkNow is what check_now would cost, scoring only what is new to the person or everything they could be shown again. Use it when asked if all is well, or why nothing has come from a source; for one story, use find_stories.',
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }) => {
        const now = new Date();
        const [{ troubles, runs, missed }, { cents, everythingAgainCents }] = await Promise.all([
            readRuns(env, actor.username, now),
            checkCost(orm(env.DB), actor.username, now),
        ]);
        return {
            signedInAs: actor.username,
            checkNow: { costInCents: cents, everythingAgainCostInCents: everythingAgainCents },
            sourcesInTrouble: troubles,
            missedRunDueAt: missed,
            latestRuns: runs.slice(0, RUNS).map((run) => ({ ...run, state: markOf(run) })),
        };
    },
});
