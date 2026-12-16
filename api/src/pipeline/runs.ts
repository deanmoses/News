import { momentOf, type RunStarter } from '@news/shared';
import { NonRetryableError } from 'cloudflare:workflows';
import { type SQL, and, eq, gte, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import { type Orm, orm, schema } from '../db';
import { SILENT_MS, silentEnd } from './going';
import { isGroupingDue } from './grouping';
import type { Collection, DailySummary, RunSummary } from './run';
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

/**
 * Starts a run for `username` when something they follow has brought what is yet to be scored for them, so that it comes
 * in a minute and not the next day. What they followed stands whether or not a run could be started: one that is going
 * is followed by another (bringInSince()), and the daily one brings the rest.
 */
export async function bringIn(env: Pick<Env, 'DB' | 'PIPELINE'>, username: string): Promise<void> {
    try {
        if (await hasWaiting(orm(env.DB), username, new Date())) {
            await startRun(env, username, { startedBy: 'user' });
        }
    } catch (error) {
        if (!(error instanceof AlreadyRunning)) {
            console.error({ event: 'follow_start_failed', username, error: String(error) });
        }
    }
}

/**
 * Brings in what `username` followed while their run `instanceId` was going, which may have come too late for it. Only
 * what was followed since that run began starts another, so one that leaves something unscored does not repeat for ever.
 */
export async function bringInSince(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    username: string,
    instanceId: string,
): Promise<void> {
    const { follow, run, userFollow } = schema;
    const database = orm(env.DB);
    const began = database.select({ at: run.createdAt }).from(run).where(eq(run.instanceId, instanceId));
    const [source, person] = await Promise.all([
        database
            .select({ id: follow.sourceId })
            .from(follow)
            .where(and(eq(follow.username, username), eq(follow.active, true), gte(follow.updatedAt, began)))
            .limit(1)
            .get(),
        database
            .select({ followed: userFollow.followed })
            .from(userFollow)
            .where(and(eq(userFollow.username, username), gte(userFollow.createdAt, began)))
            .limit(1)
            .get(),
    ]);
    if (source !== undefined || person !== undefined) {
        await bringIn(env, username);
    }
}

/** Starts the daily run, which fetches for everyone and then starts a run for each user. */
export async function startDailyRun(env: Pick<Env, 'DB' | 'PIPELINE'>, cron: string): Promise<string> {
    return launch(env, null, { startedBy: 'schedule', cron }, {});
}

/**
 * What a run does first: settles the rows of earlier runs that never recorded their end; writes its own row if nobody
 * did, as for one started by a command; and drops rows past their keep. Answers how it was started.
 *
 * @param username - Whose run it is, null for the daily one.
 * @throws NonRetryableError when the run does not have its user's place, so that it goes no further.
 */
export async function recordStart(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    instanceId: string,
    username: string | null,
    now: Date,
): Promise<Required<Start>> {
    const database = orm(env.DB);
    const { run } = schema;
    await settleSilent(env, ne(run.instanceId, instanceId), now);
    await database.insert(run).values({ instanceId, username, startedBy: 'hand' }).onConflictDoNothing();
    const own = await database.select().from(run).where(eq(run.instanceId, instanceId)).get();
    if (own?.finishedAt !== null) {
        throw new NonRetryableError(`${username ?? 'The daily run'} has another run going`);
    }
    await database.delete(run).where(lt(run.createdAt, momentOf(new Date(now.getTime() - KEPT_MS))));
    return { startedBy: own.startedBy, cron: own.cron };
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
