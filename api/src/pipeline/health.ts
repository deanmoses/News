import { type Run, type RunHealth, type Runs, markOf, momentOf } from '@news/shared';
import { type SQL, and, desc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import { followedBy } from '../settings/feeds';
import { type Row, isGoing, silentEnd } from './going';
import { retriesOf, troublesFor } from './retries';
import { isWhole, lastScheduled, latestDaily, scheduleOf } from './schedule';

// What a user is told of the runs: the status page's list, and whether their news is coming. That is worked out when it is
// read, from the rows and the clock, so that a run which never started or died without a word shows as plainly as one
// that recorded its own failure. A feed that does not answer, or Apple, is that source's trouble and not a run's: it is
// told of apart (troublesFor()).
//
// A run is one user's, who is told of it and of nobody else's. The daily run is nobody's: it fetches for everyone and
// starts a run for each user. So a user is told of the daily run itself only while it is going and when it failed
// (toldTo()), and of the hourly one never: what it could not do, the next does.

const DAY_MS = 24 * 60 * 60 * 1000;
/** How many runs the status page lists. */
const LISTED = 30;

/** What a run's row holds of what it did: the stages that finished, so any part may be missing. */
const SUMMARY = valibot.object({
    newItems: valibot.optional(valibot.number()),
    scored: valibot.optional(valibot.number()),
    unscored: valibot.optional(valibot.number()),
    stopped: valibot.optional(valibot.array(valibot.string())),
    /** Null when grouping had no trouble. */
    groupingStopped: valibot.optional(valibot.nullable(valibot.string())),
    /** The last stage's, which says the run got through them all. */
    pagesAsked: valibot.optional(valibot.number()),
});

/** What a run did, as far as it is a user's to know. */
type Did = valibot.InferOutput<typeof SUMMARY>;

/** What a run's row says it did. Of the daily run that is nothing, since it scores for nobody. */
function didIn(row: Row): Did {
    const parsed = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), SUMMARY), row.summary);
    return parsed.success ? parsed.output : {};
}

/**
 * Whether every part of a run worked: it ended without an error, got through every stage, and left nothing undone. An item
 * the model would not judge is left out for good, so it is no trouble, though `stopped` names it.
 */
function isGood(row: Row, { unscored, groupingStopped, pagesAsked }: Did): boolean {
    return (
        row.finishedAt !== null &&
        row.error === null &&
        pagesAsked !== undefined &&
        groupingStopped === null &&
        unscored === 0
    );
}

/** How a run that did `did` stands by its row alone. */
function stateOf(row: Row, did: Did, now: Date): Run['state'] {
    if (isGoing(row, now)) {
        return 'running';
    }
    return isGood(row, did) ? 'good' : 'failed';
}

/** The query for the latest runs among those of `where`. */
function latestRuns(database: Orm, where: SQL | undefined, limit: number) {
    return database.select().from(schema.run).where(where).orderBy(desc(schema.run.id)).limit(limit);
}

/** Whether a run is one that every user is told of beside their own: a daily run that is going or failed. */
function isShared(): SQL | undefined {
    const { run } = schema;
    return and(isNull(run.username), isWhole, or(isNull(run.finishedAt), isNotNull(run.error)));
}

/** The runs that `username` is told of. */
function toldTo(username: string): SQL | undefined {
    return or(eq(schema.run.username, username), isShared());
}

/**
 * The run that says how things stand for `username`, and when the daily run was missed, if it was. The run is their own
 * latest, unless a daily run they are told of started or failed after that one began. It fails after when its trouble came
 * once the users' runs had started, as with the backup. All of it is one call, which is one moment.
 */
async function latestFor(
    database: Orm,
    username: string,
    now: Date,
): Promise<{ latest: Row | undefined; missed: Date | null }> {
    const [[own], [shared], [scheduled]] = await database.batch([
        latestRuns(database, eq(schema.run.username, username), 1),
        latestRuns(database, isShared(), 1),
        latestDaily(database),
    ]);
    const isLater =
        own !== undefined && shared !== undefined && (shared.finishedAt ?? shared.createdAt) > own.createdAt;
    const latest = isLater ? shared : (own ?? shared);
    return { latest, missed: scheduleOf(scheduled, latest, now).missed };
}

/**
 * Whether a run failed its user: it did not finish, or scored nothing of what it had to. One that finished with a part
 * missing, as one item unscored, did not.
 */
function isFailed(row: Row, now: Date): boolean {
    const did = didIn(row);
    // One that has not finished and whose time is up never will.
    return (
        stateOf(row, did, now) === 'failed' &&
        (row.finishedAt === null || markOf(report(row, did, now, row.error)) === 'failed')
    );
}

/** The latest run, and whether news is coming to `username`, for the reading view's header. Null before there has been a run. */
export async function readHealth(database: Orm, username: string, now: Date): Promise<RunHealth | null> {
    const { latest, missed } = await latestFor(database, username, now);
    if (latest === undefined) {
        return null;
    }
    return { at: latest.createdAt, health: missed !== null || isFailed(latest, now) ? 'failed' : 'good' };
}

/**
 * What the latest run means to a user who has nothing to show for it: whether it is yet to come, is going on, failed
 * them, or worked and found nothing.
 *
 * @param followed - When they followed the latest of their sources and people, and how many items from them still wait for a
 * score.
 */
export async function checkOf(
    database: Orm,
    username: string,
    followed: { since: number; unscored: number },
    now: Date,
): Promise<'waiting' | 'checking' | 'failed' | 'nothing'> {
    const { latest, missed } = await latestFor(database, username, now);
    if (missed !== null) {
        return 'failed';
    }
    // Before whether it began too early, since what was followed while it was going is brought in as it ends.
    if (latest !== undefined && isGoing(latest, now)) {
        return 'checking';
    }
    if (latest === undefined || Date.parse(latest.createdAt) < followed.since) {
        return 'waiting';
    }
    const [feeds, retries] = await Promise.all([followedBy(database, username), retriesOf(database, 'feed')]);
    const isSilent = feeds.length > 0 && feeds.every(({ id }) => retries.has(id));
    return isFailed(latest, now) || followed.unscored > 0 || isSilent ? 'failed' : 'nothing';
}

function report(row: Row, summary: Did, now: Date, error: string | null): Run {
    return {
        id: row.id,
        startedAt: row.createdAt,
        finishedAt: row.finishedAt,
        startedBy: row.startedBy,
        state: stateOf(row, summary, now),
        error,
        newItems: summary.newItems ?? null,
        scored: summary.scored ?? null,
        unscored: summary.unscored ?? null,
        stopped: summary.stopped ?? [],
        groupingStopped: summary.groupingStopped ?? null,
    };
}

/**
 * What the status page tells `username`: their sources in trouble, and the latest runs, newest first. A run that never said how it ended
 * has Cloudflare's account.
 */
export async function readRuns(env: Pick<Env, 'DB' | 'PIPELINE'>, username: string, now: Date): Promise<Runs> {
    const database = orm(env.DB);
    const [rows, troubles] = await Promise.all([
        latestRuns(database, toldTo(username), LISTED),
        troublesFor(database, username, now),
    ]);
    const runs = await Promise.all(
        rows.map(async (row) => {
            const ending = await silentEnd(env, row, now);
            const isSilent = row.finishedAt === null && (ending !== null || !isGoing(row, now));
            const error = row.error ?? ending?.error ?? (isSilent ? 'The run has not finished' : null);
            return {
                ...report(row, didIn(row), now, error),
                ...(isSilent ? { state: 'failed' as const } : {}),
            };
        }),
    );
    const { due, missed } = await lastScheduled(database, rows[0], now);
    return {
        troubles,
        runs,
        missed: missed === null ? null : momentOf(missed),
        next: due === null ? null : momentOf(new Date(due.getTime() + DAY_MS)),
    };
}
