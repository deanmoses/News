import { type Moment, momentOf } from '@news/shared';
import { type AnyColumn, and, eq, or, sql } from 'drizzle-orm';
import { type Orm, rowsOf, schema } from '../db';
import { type FeedItem, type FeedStory, PARSER_VERSION, taken } from './feed';
import type { Validators } from './fetch';
import { chunks } from './pool';

/** Rows per insert, of the small rows kept beside an item. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;

/**
 * The id of a new item: the first ten hex digits of the SHA-1 of its link, as the prototype made them. It keeps the id when
 * its link changes (relink()), so an item that is stored is looked for by its link and its guid too.
 */
export async function itemId(link: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(link));
    const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return hex.slice(0, 10);
}

/** An item as a feed has it now, with the id it would be stored under. */
type Incoming<Story extends FeedStory = FeedItem> = Story & { id: string };
/** A stored item that an incoming one is. */
interface Known<Story extends FeedStory = FeedItem> {
    row: Incoming<Story>;
    id: string;
    sourceId: number;
    link: string;
    title: string;
    summary: string;
    authors: string[] | null;
    categories: string[] | null;
    durationSeconds: number | null;
    /** Whether the feed's guid is already kept for it. */
    isCalled: boolean;
}

/** What a feed has, to be looked for in the database. Of those it gives one link, which cannot be told apart, the first. */
export async function incoming<Story extends FeedStory>(stories: readonly Story[]): Promise<Incoming<Story>[]> {
    const byLink = new Map(stories.toReversed().map((story) => [story.link, story]));
    const apart = stories.filter((story) => byLink.get(story.link) === story);
    return Promise.all(apart.map(async (story) => ({ ...story, id: await itemId(story.link) })));
}

/**
 * Stores the items of one source that the database does not have, and answers how many those were. One already there that
 * this source brought is given the link, the headline, the summary and the rest that its feed has for it now, and keeps its scores. One
 * that another source brought is left as it is. What this source calls each is kept, and that it carries another's item too.
 *
 * @param older - Items the source has too that are not to be stored, only put right where they already are.
 */
export async function storeItems(
    database: Orm,
    sourceId: number,
    items: readonly FeedItem[],
    older: readonly FeedItem[] = [],
): Promise<number> {
    const rows = await incoming(items);
    const known = await knownAmong(database, sourceId, rows);
    const isKnown = new Set(known.map(({ row }) => row));
    const unknown = rows.filter((row) => !isKnown.has(row));
    const stored = new Set(await insertNew(database, sourceId, unknown));
    if (stored.size < unknown.length) {
        // Another run has stored the rest since.
        const rest = unknown.filter(({ id }) => !stored.has(id));
        known.push(...(await knownAmong(database, sourceId, rest)));
    }
    await putRight(database, sourceId, [...known, ...(await knownAmong(database, sourceId, await incoming(older)))]);
    await recordAlsoIn(database, sourceId, known);
    await keepGuids(database, sourceId, [
        ...known.filter((each) => !each.isCalled && isSure(each)),
        ...unknown.filter(({ id }) => stored.has(id)).map((row) => ({ row, id: row.id })),
    ]);
    return stored.size;
}

/**
 * Stores items that are not there, and answers the ids of those it stored: one that another run has stored since is passed
 * over. They go to the statement as one value, however many they are and whatever is kept of each, since D1 takes a hundred
 * values in a statement and an item is more than ten of them. What is not named here has its default.
 */
async function insertNew(database: Orm, sourceId: number, items: readonly Incoming[]): Promise<string[]> {
    if (items.length === 0) {
        return [];
    }
    const { item } = schema;
    const named = (column: AnyColumn) => sql.identifier(column.name);
    const fed = rowsOf(items.map(({ guid: _guid, ...row }) => row));
    // `WHERE true` is what lets SQLite tell the conflict clause from a join.
    const inserted = await database.all<{ id: string }>(sql`
        INSERT INTO ${item} (
            ${named(item.id)}, ${named(item.sourceId)}, ${named(item.title)}, ${named(item.link)}, ${named(item.summary)},
            ${named(item.publishedOn)}, ${named(item.imageUrl)}, ${named(item.authors)}, ${named(item.categories)},
            ${named(item.durationSeconds)}
        )
        SELECT
            value ->> 'id', ${sourceId}, value ->> 'title', value ->> 'link', value ->> 'summary',
            value ->> 'publishedOn', value ->> 'imageUrl', json_extract(value, '$.authors'),
            json_extract(value, '$.categories'), value ->> 'durationSeconds'
        FROM ${fed}
        WHERE true
        ON CONFLICT DO NOTHING
        RETURNING ${named(item.id)} AS id
    `);
    return inserted.map(({ id }) => id);
}

/** How far apart two days may be and still be one, as a feed may tell a story's day in another time zone. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Those of `rows` that are stored, each with the item it is: the one with its link, else the one this source calls by its guid,
 * else the one that had its link first. Some feeds give an old guid to a new story, so a guid counts only when the title or the
 * day is the same too.
 */
export async function knownAmong<Story extends FeedStory>(
    database: Orm,
    sourceId: number,
    rows: readonly Incoming<Story>[],
): Promise<Known<Story>[]> {
    const { item, itemGuid } = schema;
    const asked = rowsOf(rows.map(({ id, link, guid }) => ({ id, link, guid })));
    const found = await database
        .select({
            id: item.id,
            link: item.link,
            title: item.title,
            summary: item.summary,
            authors: item.authors,
            categories: item.categories,
            durationSeconds: item.durationSeconds,
            publishedOn: item.publishedOn,
            sourceId: item.sourceId,
            guid: itemGuid.guid,
        })
        .from(item)
        .leftJoin(itemGuid, and(eq(itemGuid.itemId, item.id), eq(itemGuid.sourceId, sourceId)))
        .where(
            or(
                sql`${item.link} IN (SELECT value ->> 'link' FROM ${asked})`,
                sql`${item.id} IN (SELECT value ->> 'id' FROM ${asked})`,
                sql`${item.id} IN (
                    SELECT item_id FROM item_guid
                    WHERE source_id = ${sourceId} AND guid IN (SELECT value ->> 'guid' FROM ${asked})
                )`,
            ),
        )
        .all();
    const byLink = new Map(found.map((each) => [each.link, each]));
    const byId = new Map(found.map((each) => [each.id, each]));
    const byGuid = new Map(found.map((each) => [each.guid, each]));
    return rows.flatMap((row) => {
        const called = row.guid === null ? undefined : byGuid.get(row.guid);
        const isSame =
            called !== undefined &&
            (called.title === row.title ||
                Math.abs(Date.parse(called.publishedOn) - Date.parse(row.publishedOn)) <= DAY_MS);
        const one = byLink.get(row.link) ?? (isSame ? called : undefined) ?? byId.get(row.id);
        return one === undefined
            ? []
            : [
                  {
                      row,
                      id: one.id,
                      sourceId: one.sourceId,
                      link: one.link,
                      title: one.title,
                      summary: one.summary,
                      authors: one.authors,
                      categories: one.categories,
                      durationSeconds: one.durationSeconds,
                      isCalled: called?.id === one.id,
                  },
              ];
    });
}

/** The items that `sourceId` brought and has another link for now, each with that. Another source's keep the link that one gave. */
export function changedLinks(sourceId: number, known: readonly Known<FeedStory>[]): { id: string; link: string }[] {
    return known
        .filter((each) => each.sourceId === sourceId && each.link !== each.row.link)
        .map(({ id, row: { link } }) => ({ id, link }));
}

/**
 * Whether an item is known by the link or the guid it has. One known only by the first link it had may be another story, which its
 * site has put there since, so nothing is changed by it.
 */
function isSure({ link, row, isCalled }: Known): boolean {
    return link === row.link || isCalled;
}

/** Gives those of `all` that `sourceId` brought what its feed says of them now. */
async function putRight(database: Orm, sourceId: number, all: readonly Known[]): Promise<void> {
    // Of two of the feed's that are taken for one item, the one with its link counts.
    const sure = all
        .filter((each) => isSure(each))
        .toSorted((a, b) => Number(a.link === a.row.link) - Number(b.link === b.row.link));
    const known = [...new Map(sure.map((each) => [each.id, each])).values()];
    const links = changedLinks(sourceId, known);
    if (links.length > 0) {
        await relink(database, links);
    }
    const words = changedWords(sourceId, known);
    if (words.length > 0) {
        await reword(database, words);
    }
}

/** What a feed says of an item that is taken from it again each time it is read. */
type Said = Pick<Incoming, 'id' | 'title' | 'summary' | 'authors' | 'categories' | 'durationSeconds'>;

/** What is stored beside the headline and the summary, as one value to compare. */
function restOf({
    authors,
    categories,
    durationSeconds,
}: Pick<Known, 'authors' | 'categories' | 'durationSeconds'>): string {
    return JSON.stringify([authors, categories, durationSeconds]);
}

/**
 * The items that `sourceId` brought and has another headline, summary, authors, categories or length for now, each with
 * those. A summary that is gone is no better than the one there was, so that one stays.
 */
function changedWords(sourceId: number, known: readonly Known[]): Said[] {
    return known
        .filter(
            ({ sourceId: of, title, summary, row, ...stored }) =>
                of === sourceId &&
                (row.title !== title ||
                    (row.summary !== '' && row.summary !== summary) ||
                    restOf(row) !== restOf(stored)),
        )
        .map(({ id, summary, row: { title, authors, categories, durationSeconds, ...row } }) => ({
            id,
            title,
            summary: row.summary || summary,
            authors,
            categories,
            durationSeconds,
        }));
}

/**
 * Gives items what their feed says of them now. Their scores stay: most changes are a matter of wording, and a score costs
 * money. It is also how an item stored before its authors, categories and length were kept is given them.
 */
async function reword(database: Orm, items: readonly Said[]): Promise<void> {
    const { item } = schema;
    const words = rowsOf(items);
    await database
        .update(item)
        .set({
            title: sql`(SELECT value ->> 'title' FROM ${words} WHERE value ->> 'id' = ${item.id})`,
            summary: sql`(SELECT value ->> 'summary' FROM ${words} WHERE value ->> 'id' = ${item.id})`,
            // A list as JSON, as the column holds it, and a null as none.
            authors: sql`(SELECT json_extract(value, '$.authors') FROM ${words} WHERE value ->> 'id' = ${item.id})`,
            categories: sql`(SELECT json_extract(value, '$.categories') FROM ${words} WHERE value ->> 'id' = ${item.id})`,
            durationSeconds: sql`(SELECT value ->> 'durationSeconds' FROM ${words} WHERE value ->> 'id' = ${item.id})`,
        })
        .where(sql`${item.id} IN (SELECT value ->> 'id' FROM ${words})`);
}

/** Records that a source carries those of `known` that are stored under another. */
async function recordAlsoIn(database: Orm, sourceId: number, known: readonly Known[]): Promise<void> {
    const elsewhere = known.filter((each) => each.sourceId !== sourceId);
    for (const chunk of chunks(elsewhere, ROWS_PER_INSERT)) {
        await database
            .insert(schema.itemAlsoIn)
            .values(chunk.map(({ id }) => ({ itemId: id, sourceId })))
            .onConflictDoNothing();
    }
}

/** Keeps what a source calls each item. A guid it has used before is from now on the newer item's. */
async function keepGuids(
    database: Orm,
    sourceId: number,
    items: readonly { row: Incoming; id: string }[],
): Promise<void> {
    const { itemGuid } = schema;
    const called = items.flatMap(({ row: { guid }, id }) => (guid === null ? [] : [{ sourceId, guid, itemId: id }]));
    for (const chunk of chunks(called, ROWS_PER_INSERT)) {
        await database
            .insert(itemGuid)
            .values(chunk)
            .onConflictDoUpdate({
                target: [itemGuid.sourceId, itemGuid.guid],
                set: { itemId: sql`excluded.item_id`, updatedAt: schema.NOW },
            });
    }
}

/**
 * The statement that gives items the links their feed has for them now, so that it does not bring each in again as a new
 * one. A link that some other item has is left with that one.
 */
export function relink(database: Pick<Orm, 'update'>, items: readonly { id: string; link: string }[]) {
    const { item } = schema;
    const links = rowsOf(items);
    const link = sql<string>`(SELECT value ->> 'link' FROM ${links} WHERE value ->> 'id' = ${item.id})`;
    return database
        .update(item)
        .set({ link })
        .where(
            and(
                sql`${item.id} IN (SELECT value ->> 'id' FROM ${links})`,
                sql`NOT EXISTS (SELECT 1 FROM ${item} AS other WHERE other.link = ${link})`,
            ),
        );
}

/** What a run got from one feed: its items and the validators of the copy they came from, or nothing new to read. */
export type Collected = { changed: true; items: readonly FeedItem[]; validators: Validators } | { changed: false };

/**
 * Stores what a run got from one source's feed and answers how many items were new. Records that the feed answered.
 * The copy's validators are kept only once its items are stored, so a feed that could not be stored is read again
 * next run.
 */
export async function storeFeed(
    database: Orm,
    { id: sourceId, feedCollectedAt }: { id: number; feedCollectedAt: Moment | null },
    feed: Collected,
    now: Date,
): Promise<number> {
    let stored = 0;
    if (feed.changed) {
        const count = taken(feed.items, feedCollectedAt, now);
        stored = await storeItems(database, sourceId, feed.items.slice(0, count), feed.items.slice(count));
    }
    await database
        .update(schema.source)
        .set({
            feedCollectedAt: momentOf(now),
            ...(feed.changed && {
                feedEtag: feed.validators.etag,
                feedLastModified: feed.validators.lastModified,
                feedParser: PARSER_VERSION,
            }),
        })
        .where(eq(schema.source.id, sourceId));
    return stored;
}
