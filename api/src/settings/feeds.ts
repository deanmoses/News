import type { Moment, Source } from '@news/shared';
import { type SQL, and, asc, eq, exists, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';

// The feeds are everyone's; whether one is followed, and its priority, are each user's own. A `Source` is the two
// together: a feed as one user has it.

/** The query for feedsOf(), for a batch that reads them with something else; each row is made a source by sourceOf(). */
export function feedsQuery(database: Orm, username: string | null, where?: SQL) {
    const { follow, source } = schema;
    return database
        .select({
            id: source.id,
            name: source.name,
            section: source.section,
            feedUrl: source.feedUrl,
            kind: source.kind,
            cadence: source.cadence,
            active: follow.active,
            inactiveReason: follow.inactiveReason,
            priority: follow.priority,
            applePodcastsId: source.applePodcastsId,
            description: source.description,
            /** Whether anyone follows it. */
            isFollowed: sql<number>`${isFollowed(database)}`,
        })
        .from(source)
        .leftJoin(
            follow,
            and(eq(follow.sourceId, source.id), username === null ? sql`FALSE` : eq(follow.username, username)),
        )
        .where(where)
        .orderBy(asc(source.id));
}

/** A row of feedsQuery() as a source. One the user has said nothing of has no `active` or `priority` there. */
export function sourceOf({ isFollowed: _, ...row }: Awaited<ReturnType<typeof feedsQuery>>[number]): Source {
    return { ...row, active: row.active ?? false, priority: row.priority ?? 'normal' };
}

/**
 * The feeds `where` picks, every one without it, as `username` has them, in the order they were added. One the user has
 * no row for is one they do not follow and have said nothing of, as every feed is to nobody in particular (null).
 *
 * This is every feed, for what goes by the ones a user follows. What a user is told comes from feedsKnownTo().
 */
export async function feedsOf(database: Orm, username: string | null, where?: SQL): Promise<Source[]> {
    const rows = await feedsQuery(database, username, where);
    return rows.map((row) => sourceOf(row));
}

/**
 * The feeds of feedsOf() that `username` may know of. One that nobody follows is kept from a user who has said nothing of
 * it: it is there only because someone stopped it or turned it down, which is theirs alone to know. Whatever answers a
 * user goes by this, or by the `sources` of a snapshot, so that to them it is as if the feed were not there.
 */
export async function feedsKnownTo(database: Orm, username: string, where?: SQL): Promise<Source[]> {
    return feedsOf(database, username, and(where, or(isNotNull(schema.follow.username), isFollowed(database))));
}

/** Whether two feeds go by one title and kind, and so are one source to a user, as one that has moved and its old address. */
export function isSameSource(one: Titled, other: Titled): boolean {
    return one.kind === other.kind && one.name === other.name && one.section === other.section;
}

/** What tells a user one source from another. */
export type Titled = Pick<Source, 'name' | 'section' | 'kind'>;

/** The title of a feed, as `titleOf()` has it, of the table a query calls `alias`. */
export function titleSql(alias = 'source'): SQL<string> {
    const table = sql.identifier(alias);
    return sql<string>`(${table}.name || coalesce(': ' || ${table}.section, ''))`;
}

/** Where the user stands on a feed: they follow it, have stopped it or turned it down, or have said nothing of it. */
export function standingOn({ active, inactiveReason }: Source): 'followed' | 'stopped' | 'not followed' {
    if (active) {
        return 'followed';
    }
    return inactiveReason === null ? 'not followed' : 'stopped';
}

/**
 * Whether `username` follows the source a query is at, or, without one, whether anyone does, which is what keeps it
 * collected. One who was removed does not count.
 */
export function isFollowed(database: Orm, username: string | null = null): SQL {
    const { follow, source, user } = schema;
    return exists(
        database
            .select({ username: follow.username })
            .from(follow)
            .innerJoin(user, eq(user.username, follow.username))
            .where(
                and(
                    eq(follow.sourceId, source.id),
                    eq(follow.active, true),
                    isNull(user.removedAt),
                    username === null ? undefined : eq(follow.username, username),
                ),
            ),
    );
}

/** The feeds `username` follows: the id and the name of each, and when they first said something of it. */
export async function followedBy(database: Orm, username: string): Promise<{ id: number; name: string; at: Moment }[]> {
    const { follow, source } = schema;
    return database
        .select({ id: source.id, name: source.name, at: follow.createdAt })
        .from(follow)
        .innerJoin(source, eq(source.id, follow.sourceId))
        .where(and(eq(follow.username, username), eq(follow.active, true)))
        .all();
}

/** Everyone who may log in, the first user first. */
export async function users(database: Orm): Promise<string[]> {
    const { user } = schema;
    const rows = await database
        .select({ username: user.username })
        .from(user)
        .where(isNull(user.removedAt))
        .orderBy(asc(user.createdAt), asc(user.username))
        .all();
    return rows.map(({ username }) => username);
}
