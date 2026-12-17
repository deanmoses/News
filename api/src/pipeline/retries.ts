import { type Moment, type RetrySubject, type Trouble, dayOf, momentOf } from '@news/shared';
import { and, asc, eq, isNotNull, lte } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { isFollowed, titleSql } from '../settings/feeds';

// What is to be asked again, a feed or Apple Podcasts about a podcast, and when. Each source's trouble is kept with the
// source and not with the run that met it, so that one that fails is nothing to do with how the run went. This is how
// things stand now: an answer takes the row away.

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/**
 * How long after it was asked a thing is asked again: at the next hourly run, or at the one a day later. Each is a little
 * short of that, since a run asks some while after it is fired.
 */
const SOON_MS = 25 * MINUTE_MS;
const NEXT_DAY_MS = DAY_MS - 10 * MINUTE_MS;
/** How long a thing is in trouble before its users are told. Most of it passes in a day. */
const TOLD_AFTER_MS = 3 * DAY_MS;

export type Retry = typeof schema.sourceRetry.$inferSelect;

/** What waits to be asked again about `subject`, by the source's id. */
export async function retriesOf(database: Orm, subject: RetrySubject): Promise<Map<number, Retry>> {
    const rows = await database.select().from(schema.sourceRetry).where(eq(schema.sourceRetry.subject, subject)).all();
    return new Map(rows.map((row) => [row.sourceId, row]));
}

/** Whether what waits to be asked again may be, at `now`. */
export function isRetryDue(retry: Pick<Retry, 'nextAt'>, now: Date): boolean {
    return retry.nextAt <= momentOf(now);
}

async function keep(
    database: Orm,
    row: Pick<Retry, 'sourceId' | 'subject' | 'askedAt' | 'nextAt' | 'error' | 'failingSince'>,
): Promise<void> {
    const { sourceRetry } = schema;
    await database
        .insert(sourceRetry)
        .values(row)
        .onConflictDoUpdate({
            target: [sourceRetry.sourceId, sourceRetry.subject],
            set: { ...row, updatedAt: schema.NOW },
        });
}

/** When to ask again: at the next hourly run while that may soon help, else the next day. */
function nextAfter(now: Date, isSoon: boolean): Moment {
    return momentOf(new Date(now.getTime() + (isSoon ? SOON_MS : NEXT_DAY_MS)));
}

/**
 * Records that a source gave no answer, and why. It is asked again every hour for a day and then once a day.
 *
 * @param mayPass - Whether the trouble may pass by itself. A site that refuses is asked once a day from the start.
 */
export async function keepFailure(
    database: Orm,
    { sourceId, subject }: Pick<Retry, 'sourceId' | 'subject'>,
    { error, mayPass, now }: { error: string; mayPass: boolean; now: Date },
): Promise<void> {
    const { sourceRetry } = schema;
    const before = await database
        .select({ failingSince: sourceRetry.failingSince })
        .from(sourceRetry)
        .where(and(eq(sourceRetry.sourceId, sourceId), eq(sourceRetry.subject, subject)))
        .get();
    const failingSince = before?.failingSince ?? momentOf(now);
    const isNew = now.getTime() - Date.parse(failingSince) < DAY_MS;
    await keep(database, {
        sourceId,
        subject,
        askedAt: momentOf(now),
        nextAt: nextAfter(now, mayPass && isNew),
        error: error.trim() === '' ? 'No answer' : error,
        failingSince,
    });
}

/** Records that Apple answered for a podcast without an episode it may yet list, which is no failure. */
export async function keepUnlisted(database: Orm, sourceId: number, isSoon: boolean, now: Date): Promise<void> {
    await keep(database, {
        sourceId,
        subject: 'apple',
        askedAt: momentOf(now),
        nextAt: nextAfter(now, isSoon),
        error: null,
        failingSince: null,
    });
}

/** Records that nothing more is to be asked for: the answer came. */
export async function settle(database: Orm, sourceId: number, subject: RetrySubject): Promise<void> {
    const { sourceRetry } = schema;
    await database.delete(sourceRetry).where(and(eq(sourceRetry.sourceId, sourceId), eq(sourceRetry.subject, subject)));
}

/** The ids of the feeds in trouble that someone follows and that may be asked again at `now`. */
export async function feedsToRetry(database: Orm, now: Date): Promise<number[]> {
    const { source, sourceRetry } = schema;
    const rows = await database
        .select({ id: source.id })
        .from(sourceRetry)
        .innerJoin(source, eq(source.id, sourceRetry.sourceId))
        .where(and(eq(sourceRetry.subject, 'feed'), lte(sourceRetry.nextAt, momentOf(now)), isFollowed(database, null)))
        .orderBy(asc(source.id))
        .all();
    return rows.map(({ id }) => id);
}

/**
 * What `username` is told is in trouble: of the sources they follow and no other, each that has given no answer for
 * days, the longest first. Feeds of one title with one trouble are told of once.
 */
export async function troublesFor(database: Orm, username: string, now: Date): Promise<Trouble[]> {
    const { source, sourceRetry } = schema;
    const rows = await database
        .select({
            source: titleSql(),
            subject: sourceRetry.subject,
            error: sourceRetry.error,
            since: sourceRetry.failingSince,
            collectedAt: source.feedCollectedAt,
        })
        .from(sourceRetry)
        .innerJoin(source, eq(source.id, sourceRetry.sourceId))
        .where(
            and(
                isFollowed(database, username),
                isNotNull(sourceRetry.error),
                lte(sourceRetry.failingSince, momentOf(new Date(now.getTime() - TOLD_AFTER_MS))),
            ),
        )
        .orderBy(asc(sourceRetry.failingSince), asc(source.name))
        .all();
    const told = new Map<string, Trouble>();
    for (const { error, since, collectedAt, ...row } of rows) {
        const key = JSON.stringify([row.source, row.subject, error]);
        if (error !== null && since !== null && !told.has(key)) {
            told.set(key, { ...row, error, since: dayOf(since), hasAnswered: collectedAt !== null });
        }
    }
    return [...told.values()];
}
