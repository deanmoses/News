import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { DAY } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../db';
import { users } from '../settings/feeds';
import { backUpSettings } from './backup';
import { type GroupingOutcome, NOT_GROUPED } from './grouping';
import {
    type Collection,
    type DailySummary,
    type RunSummary,
    collect,
    group,
    linkToApple,
    picture,
    plan,
    score,
    shareOf,
} from './run';
import {
    AlreadyRunning,
    type Start,
    bringInSince,
    endGroupingTurn,
    recordEnd,
    recordStart,
    startRun,
    takeGroupingTurn,
} from './runs';
import { inSteps } from './scoring';

const FAILED = { source: valibot.string(), error: valibot.string() };

/** The Collection of ./run.ts. */
const COLLECTED = valibot.object({
    feeds: valibot.number(),
    failedFeeds: valibot.array(valibot.object({ ...FAILED, lastCollected: valibot.nullable(DAY) })),
    appleFailed: valibot.array(valibot.object(FAILED)),
});

/** Whether to look for repeats even when there is nothing new among them. */
const GROUP = { group: valibot.optional(valibot.boolean(), false) };

/**
 * What a run can be given, by api/src/pipeline/runs.ts or by hand: a user's run says whose it is, and the daily run
 * nothing. `docs/operations.md` has the commands.
 */
const PARAMS = valibot.nullish(
    valibot.union([
        valibot.strictObject(GROUP),
        valibot.strictObject({
            ...GROUP,
            username: valibot.string(),
            /** What is scored again though it has a score, as the Again of ./scoring.ts. */
            rescore: valibot.optional(
                valibot.strictObject({
                    sources: valibot.optional(valibot.array(valibot.string())),
                    readingView: valibot.optional(valibot.boolean()),
                    items: valibot.optional(valibot.array(valibot.string())),
                }),
            ),
            collected: valibot.optional(COLLECTED),
        }),
    ]),
    {},
);
type Params = valibot.InferOutput<typeof PARAMS>;

/** A run by the id of its Workflow, with the steps to do its work in. */
interface Going {
    instanceId: string;
    step: WorkflowStep;
}

/**
 * A run: one user's, or the daily one that fetches for everyone and starts a run for each user. Each stage is a step that
 * is tried again on its own when it fails, so a bad minute at one end does not cost the rest. The cron trigger in
 * api/wrangler.jsonc starts the daily one, and the user theirs. Its row in `run` says how it ended, whichever way that was.
 */
export class PipelineWorkflow extends WorkflowEntrypoint<Env> {
    override async run(
        event: Readonly<WorkflowEvent<unknown>>,
        step: WorkflowStep,
    ): Promise<RunSummary | DailySummary> {
        const params = valibot.parse(PARAMS, event.payload);
        const { instanceId } = event;
        const going = { instanceId, step };
        const username = 'username' in params ? params.username : null;
        const start = await step.do('record the start', async () =>
            recordStart(this.env, instanceId, username, new Date()),
        );
        const done = {};
        try {
            const summary =
                'username' in params
                    ? await this.#forUser(going, params, done)
                    : await this.#daily(going, params, start, done);
            await step.do('record the end', async () => recordEnd(orm(this.env.DB), instanceId, summary, null));
            if (username !== null) {
                await step.do('bring in what was followed since', async () =>
                    bringInSince(this.env, username, instanceId),
                );
            }
            console.log({ event: username === null ? 'pipeline_daily' : 'pipeline_run', username, ...summary });
            return summary;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            await step.do('record the failure', async () => recordEnd(orm(this.env.DB), instanceId, done, reason));
            throw error;
        }
    }

    /**
     * Does one user's run.
     *
     * @param done - Is given what each stage did as it finishes, for the record of a run that does not get through them.
     */
    async #forUser(
        { instanceId, step }: Going,
        { username, rescore, collected: handed, group: isForced }: Extract<Params, { username: string }>,
        done: Partial<RunSummary>,
    ): Promise<RunSummary> {
        const collected: Omit<Collection, 'appleFailed'> =
            handed ?? (await step.do('fetch and store', async () => collect(this.env, username, new Date())));
        Object.assign(done, collected);
        const planned = await step.do('choose what to score', async () => plan(this.env, username, { rescore }));
        // Its steps are its own, one for each item.
        const scoring = await score(this.env, planned, inSteps(step));
        Object.assign(done, scoring);
        const grouping = await this.#group({ instanceId, step }, isForced);
        Object.assign(done, grouping);
        // Apple not answering leaves its episodes for the next run rather than failing this one.
        const apple: Pick<Collection, 'appleFailed'> =
            handed ?? (await step.do('apple podcasts', async () => linkToApple(this.env, username)));
        Object.assign(done, apple);
        const pictures = await step.do('pictures', async () => picture(this.env, username));
        return { ...collected, ...scoring, ...grouping, ...apple, ...pictures };
    }

    /**
     * Does what is done once a day for everyone, and starts each user's run as soon as their feeds are in. Whole runs for
     * every user at once would each ask the same sites.
     */
    async #daily(
        { instanceId, step }: Going,
        { group: isForced }: Params,
        start: Start,
        done: Partial<DailySummary>,
    ): Promise<DailySummary> {
        const collected = await step.do('fetch and store', async () => collect(this.env, null, new Date()));
        Object.assign(done, collected);
        const apple = await step.do('apple podcasts', async () => linkToApple(this.env, null));
        Object.assign(done, apple);
        const everyone = await step.do('list the users', async () => users(orm(this.env.DB)));
        const runsStarted: string[] = [];
        for (const username of everyone) {
            if (await this.#startFor(step, username, start, { ...collected, ...apple })) {
                runsStarted.push(username);
            }
        }
        Object.assign(done, { runsStarted });
        const grouping = isForced ? await this.#group({ instanceId, step }, true) : {};
        Object.assign(done, grouping);
        // Last, so that trouble with the bucket costs nothing else, and fails the run so the status page says so.
        const backup = await step.do('back up the settings', async () => backUpSettings(this.env, new Date()));
        return { ...collected, ...apple, ...grouping, ...backup, runsStarted };
    }

    /**
     * Starts a user's run, and answers whether it did. One whose own run is going is left to that, which fetched their
     * feeds or found them fetched within the hour. A start that fails is on its own row, and costs no other user theirs.
     */
    async #startFor(step: WorkflowStep, username: string, start: Start, all: Collection): Promise<boolean> {
        try {
            return await step.do(
                `start the run of ${username}`,
                { retries: { limit: 1, delay: '10 seconds' } },
                async () => {
                    try {
                        const collected = await shareOf(this.env, username, all);
                        await startRun(this.env, username, start, { collected });
                        return true;
                    } catch (error) {
                        if (error instanceof AlreadyRunning) {
                            return false;
                        }
                        throw error;
                    }
                },
            );
        } catch (error) {
            console.error({ event: 'pipeline_start_failed', username, error: String(error) });
            return false;
        }
    }

    /**
     * Groups when it is this run's turn, waiting for up to half an hour. A run that does not get its turn leaves what it
     * scored to the next one that does, since the items themselves say whether they have been looked at.
     */
    async #group({ instanceId, step }: Going, isForced: boolean): Promise<GroupingOutcome> {
        let hasTurn;
        try {
            hasTurn = await step.do(
                'wait for the turn to group',
                { retries: { limit: 180, delay: '10 seconds', backoff: 'constant' } },
                async () => takeGroupingTurn(this.env, instanceId, isForced, new Date()),
            );
        } catch (error) {
            return { ...NOT_GROUPED, groupingStopped: error instanceof Error ? error.message : String(error) };
        }
        if (!hasTurn) {
            return NOT_GROUPED;
        }
        // Grouping keeps a failed request to itself as scoring does, and is tried again as sparingly.
        const grouping = await step.do('group', { retries: { limit: 1, delay: '1 minute' } }, async () =>
            group(this.env, { group: isForced }),
        );
        await step.do('end the turn to group', async () => endGroupingTurn(orm(this.env.DB), instanceId));
        return grouping;
    }
}
