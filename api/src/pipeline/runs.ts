import { DAY, markOf, momentOf, type Run, type RunHealth, type RunStarter, type Runs } from '@news/shared';
import { and, desc, eq, isNotNull, isNull, lt, ne } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import type { RunSummary } from './run';
import type { Rescore } from './scoring';
import { followedBy } from '../settings/feeds';

// The record of each run: who writes it, and what it says about the pipeline's health. Health is worked out when it
// is read, from the rows and the clock, so that a run which never started or died without a word shows as plainly as
// one that recorded its own failure.
//
// A run is everyone's, and what it did for each user is theirs: one is told of trouble with the sources they follow and
// with scoring for them, and of nothing that went wrong for another alone (didFor()).

/** How late a scheduled run may start before it counts as missed, and how long one may be silent before Cloudflare is asked. */
const GRACE_MS = 10 * 60 * 1000;
/**
 * How long a run may go on before its silence is a failure. Scoring nine hundred items took eight minutes, and a run
 * scores for one user after another.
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
    /** What scoring did for each user it had anything to score for. Missing from a run before 16 December 2026. */
    users: valibot.optional(
        valibot.array(
            valibot.object({
                username: valibot.string(),
                scored: valibot.number(),
                unscored: valibot.number(),
                stopped: valibot.array(valibot.string()),
            }),
        ),
    ),
    /** Missing from a run before there was grouping, and null when grouping had no trouble. */
    groupingStopped: valibot.optional(valibot.nullable(valibot.string())),
    /** Missing from a run before Apple Podcasts links were looked up. */
    appleFailed: valibot.optional(valibot.array(valibot.object({ source: valibot.string(), error: valibot.string() }))),
    /** The last stage's, which says the run got through them all. */
    pagesAsked: valibot.optional(valibot.number()),
});

/** Whoever is told of a run. */
export interface Viewer {
    username: string;
    /** The name of each feed they follow, as often as they follow a feed of that name. */
    follows: readonly string[];
}

/** What a run did, as far as it is a user's to know. */
type Did = Omit<valibot.InferOutput<typeof SUMMARY>, 'users'>;

async function viewerOf(database: Orm, username: string): Promise<Viewer> {
    const followed = await followedBy(database, username);
    return { username, follows: followed.map(({ name }) => name) };
}

/** What a run's row says it did for `viewer`. A source goes by its name, as it does wherever a user sees one. */
function didFor({ username, follows }: Viewer, row: Row): Did {
    const parsed = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), SUMMARY), row.summary);
    if (!parsed.success) {
        return {};
    }
    const { users, feeds, failedFeeds, appleFailed, ...did } = parsed.output;
    const isFollowed = ({ source }: { source: string }): boolean => follows.includes(source);
    const scoring =
        users === undefined
            ? // Whose item an older run left out is not known, so its title is kept from everyone.
              { stopped: did.stopped?.map((reason) => reason.replace(/: left out ".*"$/sv, ': left out an item')) }
            : (users.find((user) => user.username === username) ?? { scored: 0, unscored: 0, stopped: [] });
    return {
        ...did,
        scored: scoring.scored ?? did.scored,
        unscored: scoring.unscored ?? did.unscored,
        stopped: scoring.stopped,
        feeds: feeds === undefined ? undefined : follows.length,
        failedFeeds: failedFeeds?.filter(isFollowed),
        appleFailed: appleFailed?.filter(isFollowed),
    };
}

/** Whether every part of a run worked: it ended without an error, got through every stage, and left nothing undone. */
function isGood(row: Row, did: Did): boolean {
    const { failedFeeds, unscored, stopped, groupingStopped = null, appleFailed = [], pagesAsked } = did;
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

/** Whether a run is going by its row alone, which takes one that died without a word to be until its time is up. */
function isGoing(row: Row, now: Date): boolean {
    return row.finishedAt === null && ageOf(row, now) < GOING_MS;
}

/** How a run that did `did` stands by its row alone. */
function stateOf(row: Row, did: Did, now: Date): Run['state'] {
    if (isGoing(row, now)) {
        return 'running';
    }
    return isGood(row, did) ? 'good' : 'failed';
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

function healthOf(latest: Row, did: Did, isMissed: boolean, now: Date): RunHealth['health'] {
    if (isMissed) {
        return 'failed';
    }
    if (stateOf(latest, did, now) !== 'failed') {
        return 'good';
    }
    // One that has not finished never will, its time being up.
    const isWarning = latest.finishedAt !== null && markOf(report(latest, did, now, latest.error)) === 'warning';
    return isWarning ? 'warning' : 'failed';
}

/** The latest run and how well all is for `username`, for the reading view's header. Null before there has been a run. */
export async function readHealth(database: Orm, username: string, now: Date): Promise<RunHealth | null> {
    const [[latest], viewer] = await Promise.all([latestRuns(database, 1), viewerOf(database, username)]);
    if (latest === undefined) {
        return null;
    }
    const missed = missedRun(await lastScheduled(database, now), latest, now);
    return { at: latest.createdAt, health: healthOf(latest, didFor(viewer, latest), missed !== null, now) };
}

/**
 * What the latest run means to a user who has nothing to show for it: whether it is yet to come, is going on, failed
 * them, or worked and found nothing.
 *
 * @param followed - When they followed the latest of their sources, and how many items from them still wait for a
 * score.
 */
export async function checkOf(
    database: Orm,
    viewer: Viewer,
    followed: { since: number; unscored: number },
    now: Date,
): Promise<'waiting' | 'checking' | 'failed' | 'nothing'> {
    const [latest] = await latestRuns(database, 1);
    if (missedRun(await lastScheduled(database, now), latest, now) !== null) {
        return 'failed';
    }
    if (latest === undefined || Date.parse(latest.createdAt) < followed.since) {
        return 'waiting';
    }
    if (isGoing(latest, now)) {
        return 'checking';
    }
    const did = didFor(viewer, latest);
    const { failedFeeds = [] } = did;
    const failed = new Set(failedFeeds.map(({ source }) => source));
    const isFailed =
        healthOf(latest, did, false, now) === 'failed' ||
        followed.unscored > 0 ||
        viewer.follows.every((name) => failed.has(name));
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

function report(row: Row, summary: Did, now: Date, error: string | null): Run {
    return {
        id: row.id,
        startedAt: row.createdAt,
        finishedAt: row.finishedAt,
        startedBy: row.startedBy,
        state: stateOf(row, summary, now),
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

/**
 * The latest runs for the status page as `username` is told of them, newest first. A run that never said how it ended
 * has Cloudflare's account.
 */
export async function readRuns(env: Pick<Env, 'DB' | 'PIPELINE'>, username: string, now: Date): Promise<Runs> {
    const database = orm(env.DB);
    const [rows, viewer] = await Promise.all([latestRuns(database, LISTED), viewerOf(database, username)]);
    const runs = await Promise.all(
        rows.map(async (row) => {
            const ending = await silentEnd(env, row, now);
            const isSilent = row.finishedAt === null && (ending !== null || !isGoing(row, now));
            const error = row.error ?? ending?.error ?? (isSilent ? 'The run has not finished' : null);
            return {
                ...report(row, didFor(viewer, row), now, error),
                ...(isSilent ? { state: 'failed' as const } : {}),
            };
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
 * @param rescore - What the run is to score again, when the user asks for that; nothing otherwise.
 * @throws AlreadyRunning when the user asks for a run while one is going, so that two taps start one run.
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
    const isBusy = latest !== undefined && isGoing(latest, now) && (await silentEnd(env, latest, now)) === null;
    if (startedBy === 'user' && isBusy) {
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
