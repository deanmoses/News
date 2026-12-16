import { type Moment, momentOf, type RunStarter } from '@news/shared';
import { NonRetryableError } from 'cloudflare:workflows';
import { type SQL, and, desc, eq, gt, gte, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { type Orm, orm, schema } from '../db';
import { SILENT_MS, silentEnd } from './going';
import { isGroupingDue } from './grouping';
import { type Collection, type DailySummary, type RunSummary, isDue } from './run';
import { type Again, hasWaiting } from './scoring';

// The record of each run, as it is written: who may start one, whose turn it is to group, and how each ended. What a user
// is told of it is in ./health.ts.
//
// An unfinished row holds its user's place, and a unique index lets a user have one. A run that died without a word is
// found out by asking Cloudflare, and its row is ended, which gives the place up (settleSilent()).

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a run's row is kept. */
const KEPT_MS = 90 * DAY_MS;

/**
 * Ends the rows of the runs `which` picks that died without a word, while Cloudflare still remembers them, so that what
 * they held is free.
 */
async function settleSilent(env: Pick<Env, 'DB' | 'PIPELINE'>, which: SQL, now: Date): Promise<void> {
    const database = orm(env.DB);
    const { run } = schema;
    const since = momentOf(new Date(now.getTime() - SILENT_MS));
    const silent = await database
        .select()
        .from(run)
        .where(and(isNull(run.finishedAt), lte(run.createdAt, since), which))
        .all();
    for (const row of silent) {
        const ending = await silentEnd(env, row, now);
        if (ending !== null) {
            await database
                .update(run)
                .set({ finishedAt: momentOf(now), error: ending.error ?? 'The run did not record how it ended' })
                .where(and(eq(run.id, row.id), isNull(run.finishedAt)));
        }
    }
}

/** Thrown for a run asked for while the user has one going. */
export class AlreadyRunning extends Error {}

/** Who starts a run, and the cron expression that fired when it is the schedule. */
export interface Start {
    startedBy: RunStarter;
    cron?: string | null;
}

/** What a user's run is given. */
export interface RunParams {
    /** What it is to score again, when the user asks for that. */
    rescore?: Again | undefined;
    /** The ids of the feeds it asks, when those are only the ones they have just followed; all they follow without it. */
    feeds?: readonly number[] | undefined;
    /** What became of the user's feeds, when the daily run has fetched them. */
    collected?: Collection | undefined;
}

/**
 * Starts a Workflow, having first written its row, so that a run which dies before any of its code runs is still on
 * record, and so that of two starts at once only one gets the user's place.
 */
async function launch(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    username: string | null,
    { startedBy, cron = null }: Start,
    params: object,
): Promise<string> {
    const database = orm(env.DB);
    const instanceId = crypto.randomUUID();
    const written = await database
        .insert(schema.run)
        .values({ instanceId, username, startedBy, cron })
        .onConflictDoNothing()
        .returning({ id: schema.run.id });
    if (written.length === 0) {
        throw new AlreadyRunning('A run is already going');
    }
    try {
        await env.PIPELINE.create({ id: instanceId, params });
    } catch (error) {
        await recordEnd(database, instanceId, {}, `The run could not be started: ${String(error)}`);
        throw error;
    }
    return instanceId;
}

/**
 * Starts a run for `username`, which is theirs alone.
 *
 * @throws AlreadyRunning when they have one going, whoever started it, so that two taps start one run.
 */
export async function startRun(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    username: string,
    start: Start,
    params: RunParams = {},
): Promise<string> {
    await settleSilent(env, eq(schema.run.username, username), new Date());
    return launch(env, username, start, { username, ...params });
}

/** What a user followed after a moment. */
export interface Followed {
    /** The ids of the feeds. */
    feeds: number[];
    /** When they followed the last of it, a feed or a person; null when they followed nothing. */
    latest: Moment | null;
}

/** What `username` followed after `since`, and follows still. A feed whose priority they set since counts too. */
export async function followedSince(database: Orm, username: string, since: Moment): Promise<Followed> {
    const { follow, userFollow } = schema;
    const [feeds, people] = await Promise.all([
        database
            .select({ id: follow.sourceId, at: follow.updatedAt })
            .from(follow)
            .where(and(eq(follow.username, username), eq(follow.active, true), gt(follow.updatedAt, since)))
            .orderBy(follow.sourceId)
            .all(),
        database
            .select({ at: userFollow.createdAt })
            .from(userFollow)
            .where(and(eq(userFollow.username, username), gt(userFollow.createdAt, since)))
            .all(),
    ]);
    return {
        feeds: feeds.map(({ id }) => id),
        latest:
            [...feeds, ...people]
                .map(({ at }) => at)
                .toSorted()
                .at(-1) ?? null,
    };
}

/** Whether a check of the feeds `ids` would bring `username` anything: one of them is to be asked, or an item waits. */
async function hasNews(database: Orm, username: string, ids: readonly number[], now: Date): Promise<boolean> {
    const { id, feedCollectedAt, feedParser } = schema.source;
    const feeds = await database
        .select({ feedCollectedAt, feedParser })
        .from(schema.source)
        .where(sql`${id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`)
        .all();
    return feeds.some((feed) => isDue(feed, now)) || (await hasWaiting(database, username, now));
}

/** When the latest run of `username` began, or the beginning of time before their first. */
async function latestBegan(database: Orm, username: string): Promise<Moment> {
    const { run } = schema;
    const latest = await database
        .select({ at: run.createdAt })
        .from(run)
        .where(eq(run.username, username))
        .orderBy(desc(run.id))
        .limit(1)
        .get();
    return latest?.at ?? momentOf(new Date(0));
}

/**
 * Brings `username` the news of what they have just followed, a source or a person, so that it comes in a minute and not
 * the next day. Whatever has a user follow something calls this after it, and nothing else need be done: it starts a run
 * of what they followed, unless that would bring nothing.
 *
 * What they followed stands whether or not a run could be started: one that is going takes it in, and the daily one
 * brings the rest. So this never throws.
 *
 * @param since - What they followed after this is what counts; after their latest run began, without it.
 */
export async function bringIn(env: Pick<Env, 'DB' | 'PIPELINE'>, username: string, since?: Moment): Promise<void> {
    try {
        const database = orm(env.DB);
        const { feeds } = await followedSince(database, username, since ?? (await latestBegan(database, username)));
        if (await hasNews(database, username, feeds, new Date())) {
            await startRun(env, username, { startedBy: 'user' }, { feeds });
        }
    } catch (error) {
        if (!(error instanceof AlreadyRunning)) {
            console.error({ event: 'follow_start_failed', username, error: String(error) });
        }
    }
}

/**
 * Brings in what came too late for a run of `username` that has just ended: what they followed after `seen`, the last it
 * took in. Nothing else starts another, so one that leaves something unscored does not repeat for ever.
 *
 * A check of what they just followed may also have stood in the way of the run the daily one had for them, which leaves
 * a user who has one going. Then they are given a whole one.
 */
export async function bringInSince(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    username: string,
    { seen, began, justFollowed }: { seen: Moment; began: Moment; justFollowed: boolean },
): Promise<void> {
    const database = orm(env.DB);
    const { run } = schema;
    const daily = justFollowed
        ? await database
              .select({ id: run.id })
              .from(run)
              .where(
                  and(
                      isNull(run.username),
                      gt(run.createdAt, momentOf(new Date(Date.parse(began) - DAY_MS))),
                      or(isNull(run.finishedAt), gte(run.finishedAt, began)),
                  ),
              )
              .limit(1)
              .get()
        : undefined;
    if (daily !== undefined && (await hasWaiting(database, username, new Date()))) {
        try {
            await startRun(env, username, { startedBy: 'user' });
        } catch (error) {
            if (!(error instanceof AlreadyRunning)) {
                throw error;
            }
        }
    } else if ((await followedSince(database, username, seen)).latest !== null) {
        await bringIn(env, username, seen);
    }
}

/** Starts the daily run, which fetches for everyone and then starts a run for each user. */
export async function startDailyRun(env: Pick<Env, 'DB' | 'PIPELINE'>, cron: string): Promise<string> {
    return launch(env, null, { startedBy: 'schedule', cron }, {});
}

/**
 * What a run does first: settles the rows of earlier runs that never recorded their end; writes its own row if nobody
 * did, as for one started by a command; and drops rows past their keep. Answers how it was started, and when.
 *
 * @param username - Whose run it is, null for the daily one.
 * @throws NonRetryableError when the run does not have its user's place, so that it goes no further.
 */
export async function recordStart(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    instanceId: string,
    username: string | null,
    now: Date,
): Promise<Required<Start> & { began: Moment }> {
    const database = orm(env.DB);
    const { run } = schema;
    await settleSilent(env, ne(run.instanceId, instanceId), now);
    await database.insert(run).values({ instanceId, username, startedBy: 'hand' }).onConflictDoNothing();
    const own = await database.select().from(run).where(eq(run.instanceId, instanceId)).get();
    if (own?.finishedAt !== null) {
        throw new NonRetryableError(`${username ?? 'The daily run'} has another run going`);
    }
    await database.delete(run).where(lt(run.createdAt, momentOf(new Date(now.getTime() - KEPT_MS))));
    return { startedBy: own.startedBy, cron: own.cron, began: own.createdAt };
}

/**
 * Takes the turn to group for a run, which one run has at a time. Answers false, and takes nothing, when there is nothing
 * to group: what this run scored may have been grouped by another that had its turn since.
 *
 * @throws when another run has the turn, so that the step that asks is tried again.
 */
export async function takeGroupingTurn(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    instanceId: string,
    isForced: boolean,
    now: Date,
): Promise<boolean> {
    const database = orm(env.DB);
    const { run } = schema;
    if (!(await isGroupingDue(database, now, isForced))) {
        return false;
    }
    await settleSilent(env, and(eq(run.isGrouping, true), ne(run.instanceId, instanceId)) ?? sql`FALSE`, now);
    // One statement, so that of two runs that ask at once only one finds the turn free.
    const taken = await database
        .update(run)
        .set({ isGrouping: true })
        .where(
            and(
                eq(run.instanceId, instanceId),
                sql`NOT EXISTS (
                    SELECT 1 FROM run other
                    WHERE other.is_grouping = 1 AND other.finished_at IS NULL AND other.instance_id <> ${instanceId}
                )`,
            ),
        )
        .returning({ id: run.id });
    if (taken.length === 0) {
        throw new Error('Another run is grouping');
    }
    return true;
}

/** Gives up the turn to group. A run that ends without doing so gives it up by ending. */
export async function endGroupingTurn(database: Orm, instanceId: string): Promise<void> {
    await database.update(schema.run).set({ isGrouping: false }).where(eq(schema.run.instanceId, instanceId));
}

/**
 * Records how a run ended, which gives up its user's place.
 *
 * @param summary - What the stages that finished did.
 * @param error - Why the run stopped, or null when it got through every stage.
 */
export async function recordEnd(
    database: Orm,
    instanceId: string,
    summary: Partial<RunSummary> | Partial<DailySummary>,
    error: string | null,
): Promise<void> {
    await database
        .update(schema.run)
        .set({ finishedAt: momentOf(new Date()), summary: JSON.stringify(summary), error })
        .where(eq(schema.run.instanceId, instanceId));
}
