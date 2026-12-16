import { DAY, markOf, momentOf, type Run, type RunHealth, type Runs } from '@news/shared';
import { type SQL, and, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import { followedBy } from '../settings/feeds';
import { type Row, isGoing, silentEnd } from './going';

// What a user is told of the runs: the status page's list, and the pipeline's health. Health is worked out when it is
// read, from the rows and the clock, so that a run which never started or died without a word shows as plainly as one
// that recorded its own failure.
//
// A run is one user's, who is told of it and of nobody else's. The daily run is nobody's: it fetches for everyone and
// starts a run for each user, which says what became of their feeds. So a user is told of the daily run itself only while
// it is going and when it failed (toldTo()). Runs before 16 December 2026 did everything for everyone, and each user is
// told of their part (didFor()).

/** How late a scheduled run may start before it counts as missed. */
const LATE_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How many runs the status page lists. */
const LISTED = 30;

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
    /** What scoring did for each user, in a few runs of 16 December 2026 that were everyone's. */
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

/**
 * What a run's row says it did for `viewer`: all of it when the run is theirs, and their part of one that was everyone's.
 * A source goes by its name, as it does wherever a user sees one.
 */
function didFor({ username, follows }: Viewer, row: Row): Did {
    const parsed = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), SUMMARY), row.summary);
    if (!parsed.success) {
        return {};
    }
    const { users, ...own } = parsed.output;
    if (row.username !== null) {
        return own;
    }
    const { feeds, failedFeeds, appleFailed, ...did } = own;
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

async function latestRuns(database: Orm, where: SQL | undefined, limit: number): Promise<Row[]> {
    return database.select().from(schema.run).where(where).orderBy(desc(schema.run.id)).limit(limit).all();
}

/** Whether a run is one that every user is told of beside their own: a daily run that is going or failed, or an older run. */
function isShared(): SQL | undefined {
    const { run } = schema;
    // Only a daily run says which runs it started, and only once it has ended.
    const isOlder = sql`json_type(${run.summary}, '$.runsStarted') IS NULL`;
    return and(isNull(run.username), or(isNull(run.finishedAt), isNotNull(run.error), isOlder));
}

/** The runs that `username` is told of. */
function toldTo(username: string): SQL | undefined {
    return or(eq(schema.run.username, username), isShared());
}

/**
 * The run that says how things stand for `username`: their own latest, unless a daily run they are told of started or
 * failed after that one began. It fails after when its trouble came once the users' runs had started, as with the backup.
 */
async function latestFor(database: Orm, username: string): Promise<Row | undefined> {
    const [[own], [shared]] = await Promise.all([
        latestRuns(database, eq(schema.run.username, username), 1),
        latestRuns(database, isShared(), 1),
    ]);
    if (own === undefined || shared === undefined) {
        return own ?? shared;
    }
    return (shared.finishedAt ?? shared.createdAt) > own.createdAt ? shared : own;
}

/**
 * When a run was last due by the schedule, and whether it was missed: none has started since, by the schedule or for
 * the user whose latest run is `latest`, and it is late enough to say so. The schedule is the cron expression the latest
 * scheduled run was fired by, so before the first of those none was ever due.
 */
async function lastScheduled(
    database: Orm,
    latest: Row | undefined,
    now: Date,
): Promise<{ due: Date | null; missed: Date | null }> {
    const [scheduled] = await latestRuns(database, isNotNull(schema.run.cron), 1);
    const due = lastDue(scheduled?.cron ?? '', now);
    if (due === null || now.getTime() - due.getTime() <= LATE_MS) {
        return { due, missed: null };
    }
    const isStarted = [scheduled, latest].some(
        (row) => row !== undefined && Date.parse(row.createdAt) >= due.getTime(),
    );
    return { due, missed: isStarted ? null : due };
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
    const [latest, viewer] = await Promise.all([latestFor(database, username), viewerOf(database, username)]);
    if (latest === undefined) {
        return null;
    }
    const { missed } = await lastScheduled(database, latest, now);
    return { at: latest.createdAt, health: healthOf(latest, didFor(viewer, latest), missed !== null, now) };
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
    viewer: Viewer,
    followed: { since: number; unscored: number },
    now: Date,
): Promise<'waiting' | 'checking' | 'failed' | 'nothing'> {
    const latest = await latestFor(database, viewer.username);
    if ((await lastScheduled(database, latest, now)).missed !== null) {
        return 'failed';
    }
    // Before whether it began too early, since what was followed while it was going is brought in as it ends.
    if (latest !== undefined && isGoing(latest, now)) {
        return 'checking';
    }
    if (latest === undefined || Date.parse(latest.createdAt) < followed.since) {
        return 'waiting';
    }
    const did = didFor(viewer, latest);
    const { failedFeeds = [] } = did;
    const failed = new Set(failedFeeds.map(({ source }) => source));
    const isFailed =
        healthOf(latest, did, false, now) === 'failed' ||
        followed.unscored > 0 ||
        (viewer.follows.length > 0 && viewer.follows.every((name) => failed.has(name)));
    return isFailed ? 'failed' : 'nothing';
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
    const [rows, viewer] = await Promise.all([
        latestRuns(database, toldTo(username), LISTED),
        viewerOf(database, username),
    ]);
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
    const { due, missed } = await lastScheduled(database, rows[0], now);
    return {
        runs,
        missed: missed === null ? null : momentOf(missed),
        next: due === null ? null : momentOf(new Date(due.getTime() + DAY_MS)),
    };
}
