import type { Dislike, Like, Moment, Settings } from '@news/shared';
import { type SQL, asc, eq, sql } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { type Orm, schema } from '../db';
import { feedsQuery, sourceOf } from './feeds';

// A user's settings are the sources and the preferences, each user's their own. Everything that reads or changes
// them is in this folder, so that a route, the pipeline and any other way in call the same functions.

/** A like or a dislike as its table holds it: what is the user's to say, where it sits, and when it was made. */
export interface Stored<Entry> {
    entry: Entry;
    position: number;
    createdAt: Moment;
}

/** The settings at one moment, with what an operation needs to change them (api/src/settings/save.ts). */
export interface Snapshot {
    /** Its sources are every feed there is, as the user has each. */
    settings: Settings;
    /** The ids of the feeds the user has said something of: that they follow it, or do not, or its priority. */
    said: ReadonlySet<number>;
    stored: { likes: Stored<Like>[]; dislikes: Stored<Dislike>[] };
    /** The highest id a row of each has had, so that a new one is never given an old one's. */
    lastIds: { source: number; like: number; dislike: number; change: number };
}

/**
 * The highest id a row of `table` has had, the removed ones included: the record of changes names each that was added.
 * Only likes and dislikes are ever removed.
 */
function lastId(table: SQLiteTable & { id: SQLiteColumn }, subject?: 'like' | 'dislike'): SQL<number> {
    const { settingsChange } = schema;
    const there = sql<number>`coalesce((SELECT max(${table.id}) FROM ${table}), 0)`;
    return subject === undefined
        ? there
        : sql<number>`max(${there}, coalesce((
              SELECT max(${settingsChange.subjectId}) FROM ${settingsChange} WHERE ${settingsChange.subject} = ${subject}
          ), 0))`;
}

function storedOf<Row extends { position: number; username: string; createdAt: Moment; updatedAt: Moment }>({
    position,
    username,
    createdAt,
    updatedAt,
    ...entry
}: Row): Stored<Omit<Row, 'position' | 'username' | 'createdAt' | 'updatedAt'>> {
    return { entry, position, createdAt };
}

/**
 * The settings of `username`, or with null the feeds as they are to nobody in particular. All of it is read in one
 * batch, which is one transaction, so no change is ever seen half made.
 */
export async function readSnapshot(database: Orm, username: string | null): Promise<Snapshot> {
    const { aboutUser, userDislike, userLike } = schema;
    // No user's name is blank, so nobody's has nothing said and empty lists.
    const owner = username ?? '';
    const [[ids], feeds, [about], likeRows, dislikeRows] = await database.batch([
        database
            .select({
                source: lastId(schema.source).as('source_id'),
                like: lastId(userLike, 'like').as('like_id'),
                dislike: lastId(userDislike, 'dislike').as('dislike_id'),
                change: lastId(schema.settingsChange).as('change_id'),
            })
            .from(sql`(SELECT 1)`),
        feedsQuery(database, username),
        database.select({ body: aboutUser.body }).from(aboutUser).where(eq(aboutUser.username, owner)),
        database
            .select()
            .from(userLike)
            .where(eq(userLike.username, owner))
            .orderBy(asc(userLike.position), asc(userLike.id)),
        database
            .select()
            .from(userDislike)
            .where(eq(userDislike.username, owner))
            .orderBy(asc(userDislike.position), asc(userDislike.id)),
    ]);
    if (ids === undefined) {
        throw new Error('The last ids were not read');
    }
    const likes = likeRows.map((row) => storedOf(row));
    const dislikes = dislikeRows.map((row) => storedOf(row));
    return {
        settings: {
            sources: feeds.map((row) => sourceOf(row)),
            about: about?.body ?? null,
            likes: likes.map(({ entry }) => entry),
            dislikes: dislikes.map(({ entry }) => entry),
        },
        said: new Set(feeds.filter(({ active }) => active !== null).map(({ id }) => id)),
        stored: { likes, dislikes },
        lastIds: ids,
    };
}

/**
 * Every setting of `username`: each source there is, the ones they do not follow included, and each list of preferences in
 * its order.
 */
export async function readSettings(database: Orm, username: string): Promise<Settings> {
    return (await readSnapshot(database, username)).settings;
}
