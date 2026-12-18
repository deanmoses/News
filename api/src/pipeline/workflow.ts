import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { Moment } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../db';
import { followedBy, users } from '../settings/feeds';
import { backUpSettings } from './backup';
import { faultOf } from './fault';
import { type GroupingOutcome, NOT_GROUPED } from './grouping';
import {
    type CollectOutcome,
    type RunSummary,
    type SharedSummary,
    bothCollected,
    bothScored,
    collect,
    group,
    linkToApple,
    picture,
    plan,
    score,
} from './run';
import {
    AlreadyRunning,
    type Start,
    bringInSince,
    endGroupingTurn,
    followedSince,
    recordEnd,
    recordStart,
    startRun,
    takeGroupingTurn,
} from './runs';
import { inSteps } from './scoring';

/** Whether to look for repeats even when there is nothing new among them. */
const GROUP = { group: valibot.optional(valibot.boolean(), false) };

/**
 * What a run can be given, by api/src/pipeline/runs.ts or by hand: a user's run says whose it is, the hourly run which
 * feeds it asks, and the daily run nothing. `docs/operations.md` has the commands.
 */
const PARAMS = valibot.nullish(
    valibot.union([
        valibot.strictObject({
            ...GROUP,
            /** The ids of the feeds that are to be asked again, for the hourly run. */
            retry: valibot.optional(valibot.array(valibot.number())),
        }),
        valibot.strictObject({
            ...GROUP,
            username: valibot.string(),
            /** What is scored again though it has a score, as the Again of ./scoring.ts. */
            rescore: valibot.optional(
                valibot.strictObject({
                    sources: valibot.optional(valibot.array(valibot.number())),
                    readingView: valibot.optional(valibot.boolean()),
                    items: valibot.optional(valibot.array(valibot.string())),
                }),
            ),
            /** The ids of the feeds it asks, when only some, as those that were just followed. */
            feeds: valibot.optional(valibot.array(valibot.number())),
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
 * A run: one user's, or one that fetches for everyone and starts a run for each user it has news for. Each stage is a step that
 * is tried again on its own when it fails, so a bad minute at one end does not cost the rest. The cron triggers in
 * api/wrangler.jsonc start those for everyone, and the user theirs. Its row in `run` says how it ended, whichever way that was.
 */
export class PipelineWorkflow extends WorkflowEntrypoint<Env> {
    override async run(
        event: Readonly<WorkflowEvent<unknown>>,
        step: WorkflowStep,
    ): Promise<RunSummary | SharedSummary> {
        try {
            return await this.#run(event, step);
        } catch (error) {
            // Cloudflare logs a Workflow that throws as one that went well, so nothing else would notify anyone.
            console.error({ event: 'pipeline_failed', error: faultOf(error) });
            throw error;
        }
    }

    async #run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep): Promise<RunSummary | SharedSummary> {
        const params = valibot.parse(PARAMS, event.payload);
        const { instanceId } = event;
        const going = { instanceId, step };
        const username = 'username' in params ? params.username : null;
        const start = await step.do('record the start', async () =>
            recordStart(this.env, instanceId, username, new Date()),
        );
        const done = {};
        try {
            const { summary, seen } =
                'username' in params
                    ? await this.#forUser(going, params, start.began, done)
                    : { summary: await this.#forEveryone(going, params, start, done), seen: start.began };
            await step.do('record the end', async () => recordEnd(orm(this.env.DB), instanceId, summary, null));
            if (username !== null) {
                const { began } = start;
                const isPartial = 'isPartial' in summary;
                await step.do('bring in what was followed since', async () =>
                    bringInSince(this.env, username, { seen, began, isPartial }),
                );
            }
            console.log({ event: username === null ? 'pipeline_everyone' : 'pipeline_run', username, ...summary });
            // The Workflow completes all the same, so nothing else would notify anyone.
            if ('unscored' in summary && summary.unscored > 0) {
                console.error({ event: 'pipeline_unscored', error: summary.stopped[0] });
            }
            return summary;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            await step.do('record the failure', async () => recordEnd(orm(this.env.DB), instanceId, done, reason));
            throw error;
        }
    }

    /**
     * Does one user's run, and answers what it did and when they followed the last of what it took in. What they follow
     * while it fetches and scores is fetched and scored by it too, so that several followed in a row come together.
     *
     * @param began - When the run began.
     * @param done - Is given what each stage did as it finishes, for the record of a run that does not get through them.
     */
    async #forUser(
        { instanceId, step }: Going,
        { username, rescore, feeds, group: isForced }: Extract<Params, { username: string }>,
        began: Moment,
        done: Partial<RunSummary>,
    ): Promise<{ summary: RunSummary; seen: Moment }> {
        const which = feeds === undefined ? {} : { isPartial: true as const };
        let collected: CollectOutcome = await step.do('fetch and store', async () =>
            collect(this.env, username, new Date(), feeds),
        );
        Object.assign(done, which, collected);
        const planned = await step.do('choose what to score', async () => plan(this.env, username, { rescore }));
        // Its steps are its own, one for each item.
        let scoring = await score(this.env, planned, inSteps(step));
        Object.assign(done, scoring);
        // An item is tried once in a run, however many times it looks again.
        const tried = new Set(planned?.ids);
        let seen = began;
        for (let round = 2; ; round += 1) {
            const since = seen;
            const inRound = (name: string): string => `${name}, round ${String(round)}`;
            const followed = await step.do(inRound('look for what was followed'), async () =>
                followedSince(orm(this.env.DB), username, since),
            );
            if (followed.latest === null) {
                break;
            }
            seen = followed.latest;
            const more = await step.do(inRound('fetch and store'), async () =>
                collect(this.env, username, new Date(), followed.feeds),
            );
            collected = bothCollected(collected, more);
            const next = await step.do(inRound('choose what to score'), async () => plan(this.env, username));
            const ids = next?.ids.filter((id) => !tried.has(id)) ?? [];
            if (next !== null && ids.length > 0) {
                for (const id of ids) {
                    tried.add(id);
                }
                scoring = bothScored(
                    scoring,
                    await score(this.env, { ...next, ids, newItems: ids.length }, inSteps(step)),
                );
            }
            Object.assign(done, collected, scoring);
        }
        const grouping = await this.#group({ instanceId, step }, isForced);
        Object.assign(done, grouping);
        const apple = await step.do('apple podcasts', async () => linkToApple(this.env, username));
        Object.assign(done, apple);
        const pictures = await step.do('pictures', async () => picture(this.env, username));
        return { summary: { ...which, ...collected, ...scoring, ...grouping, ...apple, ...pictures }, seen };
    }

    /**
     * Asks the sites and Apple for everyone, so that a user's run finds it done, and then starts each user's. Whole runs
     * for every user at once would each ask the same sites.
     *
     * The daily run asks every feed and is for every user. The hourly one, given `retry`, asks only those feeds, and only
     * a user who follows one that brought something has a run. So scoring that failed is not tried every hour, which
     * would cost money each time.
     */
    async #forEveryone(
        { instanceId, step }: Going,
        { group: isForced, retry }: Extract<Params, { retry?: unknown }>,
        start: Start,
        done: Partial<SharedSummary>,
    ): Promise<SharedSummary> {
        const collected = await step.do('fetch and store', async () => collect(this.env, null, new Date(), retry));
        Object.assign(done, collected);
        const apple = await step.do('apple podcasts', async () => linkToApple(this.env, null));
        Object.assign(done, apple);
        const everyone = await step.do('list the users', async () => users(orm(this.env.DB)));
        const runsStarted: string[] = [];
        for (const username of everyone) {
            const feeds = retry === undefined ? undefined : await this.#broughtTo(step, username, collected.brought);
            if (feeds?.length !== 0 && (await this.#startFor(step, username, start, feeds))) {
                runsStarted.push(username);
            }
        }
        Object.assign(done, { runsStarted });
        const grouping = isForced ? await this.#group({ instanceId, step }, true) : {};
        Object.assign(done, grouping);
        if (retry !== undefined) {
            return { ...collected, ...apple, ...grouping, runsStarted };
        }
        // Last, so that trouble with the bucket costs nothing else, and fails the run so the status page says so.
        const backup = await step.do('back up the settings', async () => backUpSettings(this.env, new Date()));
        return { ...collected, ...apple, ...grouping, ...backup, runsStarted };
    }

    /** Which of the feeds `brought`, which had something new, a user follows. */
    async #broughtTo(step: WorkflowStep, username: string, brought: readonly number[]): Promise<number[]> {
        if (brought.length === 0) {
            return [];
        }
        return step.do(`look for what came for ${username}`, async () => {
            const follows = await followedBy(orm(this.env.DB), username);
            return follows.map(({ id }) => id).filter((id) => brought.includes(id));
        });
    }

    /**
     * Starts a user's run, and answers whether it did. One whose own run is going is left to that, which fetched their
     * feeds or found them fetched within the hour. A start that fails is on its own row, and costs no other user theirs.
     *
     * @param feeds - The feeds it is for, when not all of theirs.
     */
    async #startFor(step: WorkflowStep, username: string, start: Start, feeds: number[] | undefined): Promise<boolean> {
        try {
            return await step.do(
                `start the run of ${username}`,
                { retries: { limit: 1, delay: '10 seconds' } },
                async () => {
                    try {
                        await startRun(this.env, username, start, { feeds });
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
