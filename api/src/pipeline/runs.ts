import { DAY, markOf, momentOf, type Run, type RunHealth, type RunStarter, type Runs } from '@news/shared';
import { and, desc, eq, isNotNull, isNull, lt, ne } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import type { RunSummary } from './run';
import type { Rescore } from './scoring';

// The record of each run: who writes it, and what it says about the pipeline's health. Health is worked out when it
// is read, from the rows and the clock, so that a run which never started or died without a word shows as plainly as
// one that recorded its own failure.

/** How late a scheduled run may start before it counts as missed, and how long one may be silent before Cloudflare is asked. */
const GRACE_MS = 10 * 60 * 1000;
/**
 * How long a run may go on before its silence is a failure. Scoring nine hundred items took eight minutes, and a run
 * scores for one reader after another.
 */
const GOING_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a run's row is kept. */
const KEPT_MS = 90 * DAY_MS;
/** How many runs the status page lists. */
const LISTED = 30;

type Row = typeof schema.run.$inferSelect;

/** What a run's row holds of what it did: the stages that finished, so any part may be missing. */
const SUMMARY = valibot.object({
    feeds: valibot.optional(valibot.number()),
    newItems: valibot.optional(valibot.number()),
    failedFeeds: valibot.optional(
        valibot.array(
            valibot.object({
                source: valibot.string(),
                error: valibot.string(),
                lastCollected: valibot.optional(valibot.nullable(DAY), null),
            }),
        ),
    ),
    scored: valibot.optional(valibot.number()),
    unscored: valibot.optional(valibot.number()),
    stopped: valibot.optional(valibot.array(valibot.string())),
    /** Missing from a run before there was grouping, and null when grouping had no trouble. */
    groupingStopped: valibot.optional(valibot.nullable(valibot.string())),
    /** Missing from a run before Apple Podcasts links were looked up. */
    appleFailed: valibot.optional(valibot.array(valibot.object({ source: valibot.string(), error: valibot.string() }))),
    /** The last stage's, which says the run got through them all. */
    pagesAsked: valibot.optional(valibot.number()),
});

function summaryOf(row: Row): valibot.InferOutput<typeof SUMMARY> {
    const parsed = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), SUMMARY), row.summary);
    return parsed.success ? parsed.output : {};
}

/** Whether every part of a run worked: it ended without an error, got through every stage, and left nothing undone. */
function isGood(row: Row): boolean {
    const { failedFeeds, unscored, stopped, groupingStopped = null, appleFailed = [], pagesAsked } = summaryOf(row);
    return (
        row.finishedAt !== null &&
        row.error === null &&
        pagesAsked !== undefined &&
        failedFeeds?.length === 0 &&
        stopped?.length === 0 &&
        groupingStopped === null &&
        appleFailed.length === 0 &&
        unscored === 0
    );
}

/** How long ago a run started, in milliseconds. */
function ageOf(row: Row, now: Date): number {
    return now.getTime() - Date.parse(row.createdAt);
}

/** How a run stands by its row alone, which takes one that died without a word to be going until its time is up. */
function stateOf(row: Row, now: Date): Run['state'] {
    if (row.finishedAt === null) {
        return ageOf(row, now) < GOING_MS ? 'running' : 'failed';
    }
    return isGood(row) ? 'good' : 'failed';
}

/**
 * When the schedule `cron` last came due, at or before `now`. Null for an expression that is not one time each day,
 * which is the only kind the pipeline has had.
 */
export function lastDue(cron: string, now: Date): Date | null {
    const fields = /^(?<minute>\d{1,2}) (?<hour>\d{1,2}) \* \* \*$/v.exec(cron.trim())?.groups;
    if (fields === undefined) {
        return null;
    }
    const due = new Date(now);
    due.setUTCHours(Number(fields['hour']), Number(fields['minute']), 0, 0);
    if (due.getTime() > now.getTime()) {
        due.setUTCDate(due.getUTCDate() - 1);
    }
    return due;
}

/**
 * When a run was last due by the schedule, which is the cron expression the latest scheduled run was fired by. Null
 * before the first of those.
 */
async function lastScheduled(database: Orm, now: Date): Promise<Date | null> {
    const { run } = schema;
    const scheduled = await database
        .select({ cron: run.cron })
        .from(run)
        .where(isNotNull(run.cron))
        .orderBy(desc(run.id))
        .limit(1)
        .get();
    return lastDue(scheduled?.cron ?? '', now);
}

/** The time a scheduled run was `due`, when none has started since and it is late enough to say so. */
function missedRun(due: Date | null, latest: Row | undefined, now: Date): Date | null {
    const isLate = due !== null && now.getTime() - due.getTime() > GRACE_MS;
    const startedSince = due !== null && latest !== undefined && Date.parse(latest.createdAt) >= due.getTime();
    return isLate && !startedSince ? due : null;
}

async function latestRuns(database: Orm, limit: number): Promise<Row[]> {
    return database.select().from(schema.run).orderBy(desc(schema.run.id)).limit(limit).all();
}

function healthOf(latest: Row, isMissed: boolean, now: Date): RunHealth['health'] {
    if (isMissed) {
        return 'failed';
    }
    if (stateOf(latest, now) !== 'failed') {
        return 'good';
    }
    // One that has not finished never will, its time being up.
    const isWarning = latest.finishedAt !== null && markOf(report(latest, now, latest.error)) === 'warning';
    return isWarning ? 'warning' : 'failed';
}

/** The latest run and how well all is, for the reading view's header. Null before there has been a run. */
export async function readHealth(database: Orm, now: Date): Promise<RunHealth | null> {
    const [latest] = await latestRuns(database, 1);
    if (latest === undefined) {
        return null;
    }
    const missed = missedRun(await lastScheduled(database, now), latest, now);
    return { at: latest.createdAt, health: healthOf(latest, missed !== null, now) };
}

/**
 * What the latest run means to a reader who has nothing to show for it: whether it is yet to come, is going on, failed
 * them, or worked and found nothing.
 *
 * @param followed - The names of the sources they follow, when they followed the latest of them, and how many items
 * from them still wait for a score.
 */
export async function checkOf(
    database: Orm,
    followed: { names: readonly string[]; since: number; unscored: number },
    now: Date,
): Promise<'waiting' | 'checking' | 'failed' | 'nothing'> {
    const [latest] = await latestRuns(database, 1);
    if (missedRun(await lastScheduled(database, now), latest, now) !== null) {
        return 'failed';
    }
    if (latest === undefined || Date.parse(latest.createdAt) < followed.since) {
        return 'waiting';
    }
    if (stateOf(latest, now) === 'running') {
        return 'checking';
    }
    const { failedFeeds = [] } = summaryOf(latest);
    const failed = new Set(failedFeeds.map(({ source }) => source));
    const isFailed =
        healthOf(latest, false, now) === 'failed' ||
        followed.unscored > 0 ||
        followed.names.every((name) => failed.has(name));
    return isFailed ? 'failed' : 'nothing';
}

/** What Cloudflare says when a run is created while a deploy is replacing the Worker's code. */
const MID_DEPLOY = 'does not implement the method';

/**
 * What became of a run that did not record its own end, as Cloudflare tells it. Null while it is still going. A run
 * can die before any of its code runs, as when a deploy lands while it starts, and then this is the only account.
 */
async function fate(env: Pick<Env, 'PIPELINE'>, instanceId: string): Promise<{ error: string | null } | null> {
    try {
        const instance = await env.PIPELINE.get(instanceId);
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
    } catch {
        return { error: 'The run did not finish, and Cloudflare no longer says why' };
    }
}

/** What became of a run that has been silent for long enough to ask. Null for any other, and for one still going. */
async function silentEnd(env: Pick<Env, 'PIPELINE'>, row: Row, now: Date): Promise<{ error: string | null } | null> {
    return row.finishedAt === null && ageOf(row, now) >= GRACE_MS ? fate(env, row.instanceId) : null;
}

function report(row: Row, now: Date, error: string | null): Run {
    const summary = summaryOf(row);
    return {
        id: row.id,
        startedAt: row.createdAt,
        finishedAt: row.finishedAt,
        startedBy: row.startedBy,
        state: stateOf(row, now),
        error,
        feeds: summary.feeds ?? null,
        newItems: summary.newItems ?? null,
        scored: summary.scored ?? null,
        unscored: summary.unscored ?? null,
        failedFeeds: summary.failedFeeds ?? [],
        stopped: summary.stopped ?? [],
        groupingStopped: summary.groupingStopped ?? null,
        appleFailed: summary.appleFailed ?? [],
    };
}

/** The latest runs for the status page, newest first. A run that never said how it ended has Cloudflare's account. */
export async function readRuns(env: Pick<Env, 'DB' | 'PIPELINE'>, now: Date): Promise<Runs> {
    const database = orm(env.DB);
    const rows = await latestRuns(database, LISTED);
    const runs = await Promise.all(
        rows.map(async (row) => {
            const ending = await silentEnd(env, row, now);
            const isSilent = row.finishedAt === null && (ending !== null || stateOf(row, now) === 'failed');
            const error = row.error ?? ending?.error ?? (isSilent ? 'The run has not finished' : null);
            return { ...report(row, now, error), ...(isSilent ? { state: 'failed' as const } : {}) };
        }),
    );
    const due = await lastScheduled(database, now);
    const missed = missedRun(due, rows[0], now);
    return {
        runs,
        missed: missed === null ? null : momentOf(missed),
        next: due === null ? null : momentOf(new Date(due.getTime() + DAY_MS)),
    };
}

/** Thrown for a run asked for while another is going. */
export class AlreadyRunning extends Error {}

/**
 * Starts a run, having first written its row, so that a run which dies before any of its code runs is still on record.
 *
 * @param cron - The cron expression that fired, for a scheduled run.
 * @param rescore - What the run is to score again, when the reader asks for that; nothing otherwise.
 * @throws AlreadyRunning when the reader asks for a run while one is going, so that two taps start one run.
 */
export async function startRun(
    env: Pick<Env, 'DB' | 'PIPELINE'>,
    startedBy: RunStarter,
    {
        cron = null,
        now = new Date(),
        rescore,
    }: {
        cron?: string | null;
        now?: Date;
        rescore?: Rescore;
    } = {},
): Promise<string> {
    const database = orm(env.DB);
    const [latest] = await latestRuns(database, 1);
    const isGoing =
        latest !== undefined && stateOf(latest, now) === 'running' && (await silentEnd(env, latest, now)) === null;
    if (startedBy === 'reader' && isGoing) {
        throw new AlreadyRunning('A run is already going');
    }
    const instanceId = crypto.randomUUID();
    await database.insert(schema.run).values({ instanceId, startedBy, cron });
    try {
        await env.PIPELINE.create({ id: instanceId, params: rescore === undefined ? {} : { rescore } });
    } catch (error) {
        await recordEnd(database, instanceId, {}, `The run could not be started: ${String(error)}`);
        throw error;
    }
    return instanceId;
}

/**
 * What a run does first: writes its own row if nobody did, as for one started by a command; settles the rows of earlier
 * runs that never recorded their end, while Cloudflare still remembers them; and drops rows past their keep.
 */
export async function recordStart(env: Pick<Env, 'DB' | 'PIPELINE'>, instanceId: string, now: Date): Promise<void> {
    const database = orm(env.DB);
    const { run } = schema;
    await database.insert(run).values({ instanceId, startedBy: 'hand' }).onConflictDoNothing();
    const silent = await database
        .select({ instanceId: run.instanceId })
        .from(run)
        .where(and(isNull(run.finishedAt), ne(run.instanceId, instanceId)))
        .all();
    for (const earlier of silent) {
        const ending = await fate(env, earlier.instanceId);
        if (ending !== null) {
            await database
                .update(run)
                .set({ finishedAt: momentOf(now), error: ending.error ?? 'The run did not record how it ended' })
                .where(eq(run.instanceId, earlier.instanceId));
        }
    }
    await database.delete(run).where(lt(run.createdAt, momentOf(new Date(now.getTime() - KEPT_MS))));
}

/**
 * Records how a run ended.
 *
 * @param summary - What the stages that finished did.
 * @param error - Why the run stopped, or null when it got through every stage.
 */
export async function recordEnd(
    database: Orm,
    instanceId: string,
    summary: Partial<RunSummary>,
    error: string | null,
): Promise<void> {
    await database
        .update(schema.run)
        .set({ finishedAt: momentOf(new Date()), summary: JSON.stringify(summary), error })
        .where(eq(schema.run.instanceId, instanceId));
}
