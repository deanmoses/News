import type { ClosedItem, Day, Found, ItemState, Moment } from '@news/shared';
import { type SQL, and, desc, eq, inArray, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { closedBy, shownItems } from './link';
import { CUT, faded } from '../pipeline/cut';
import { isShort } from '../pipeline/clean';
import { scoreOf } from '../pipeline/scores';
import { titleSql } from '../settings/feeds';
import { AGED_OUT, type LeftOutItem, byReason, dislikesOf } from './left-out';
import { readers, recentlyRead } from './people';
import { type Stand, type Standing, standings } from './standing';
import { versionIds } from './versions';

/** How many items a search answers in each section. */
const SECTION_MAX = 100;
/**
 * How many matches are read to fill those from, best scored first. A search that matches more can miss a closed item
 * that scored below all of them, which only a word in nearly every item would do.
 */
const READ_MAX = 500;
const QUERY_MIN = 2;
const QUERY_MAX = 100;
const WORDS_MAX = 6;

/**
 * The words of a search, or undefined when `query` is too short or too long to be one. Words past the sixth are
 * dropped.
 */
export function parsedQuery(query: string): string[] | undefined {
    const trimmed = query.trim();
    if (trimmed.length < QUERY_MIN || trimmed.length > QUERY_MAX) {
        return undefined;
    }
    return trimmed.split(/\s+/v).slice(0, WORDS_MAX);
}

/** `word` as a LIKE pattern that matches it anywhere, with LIKE's own wildcards taken literally. */
function anywhere(word: string): string {
    return `%${word.replaceAll(/[\\%_]/gv, String.raw`\$&`)}%`;
}

/** The condition, on `item` joined to `source`, that the title, summary or source's title holds each of `words`. */
export function holding(words: readonly string[]): SQL | undefined {
    const { item } = schema;
    // The three as one text, so that each word is one value: D1 takes a hundred in a statement.
    const text = sql`(${item.title} || char(10) || ${item.summary} || char(10) || ${titleSql()})`;
    return and(...words.map((word) => sql`${text} LIKE ${anywhere(word)} ESCAPE '\\'`));
}

/**
 * Every scored item the user can be shown whose title, summary or source's name holds each of `words`, whatever
 * became of it, best scored first, with where each stands at `now`. Letters match whatever their case.
 */
async function matching(database: Orm, username: string, words: readonly string[], now: Date) {
    const { item, itemState, score, source, clusterItem } = schema;
    const [rows, shared] = await Promise.all([
        shownItems(database, username, holding(words)).orderBy(desc(score.score), item.id).limit(READ_MAX).all(),
        recentlyRead(database, username, now),
    ]);
    // Shorts collected before the pipeline began leaving them out.
    const matches = rows.filter((row) => !isShort(row.link));
    // Every version of the clusters found, matched or not: a cluster closes as one, and each is named in `ids`.
    const clusters = [...new Set(matches.map((row) => row.clusterId).filter((clusterId) => clusterId !== null))];
    const versions =
        clusters.length === 0
            ? []
            : await database
                  .select({
                      id: item.id,
                      score: score.score,
                      category: score.category,
                      cadence: source.cadence,
                      seenAt: item.createdAt,
                      clusterId: clusterItem.clusterId,
                      state: itemState.state,
                      closedAt: itemState.updatedAt,
                  })
                  .from(clusterItem)
                  .innerJoin(item, eq(item.id, clusterItem.itemId))
                  .innerJoin(score, scoreOf(username))
                  .innerJoin(source, eq(source.id, item.sourceId))
                  .leftJoin(itemState, closedBy(username))
                  // One value however many there are, since D1 takes a hundred in a statement.
                  .where(sql`${clusterItem.clusterId} IN (SELECT value FROM json_each(${JSON.stringify(clusters)}))`)
                  .all();
    const placed = [...matches.filter((row) => row.clusterId === null), ...versions];
    const stands = standings(
        placed.map((row) => ({ ...row, sharedBy: shared.get(row.id) ?? [] })),
        now,
    );
    return { matches, versions, stands, isCapped: rows.length === READ_MAX };
}

type Match = Awaited<ReturnType<typeof matching>>['matches'][number];

/** The items that `rows` were left out as repeating, by id, as far as the user can open them. */
async function repeated(
    database: Orm,
    username: string,
    rows: readonly Match[],
): Promise<Map<string, { link: string; title: string; source: string }>> {
    const ids = [...new Set(rows.map((row) => row.duplicateOf).filter((id) => id !== null))];
    const others = ids.length === 0 ? [] : await shownItems(database, username, inArray(schema.item.id, ids)).all();
    return new Map(others.map((other) => [other.id, { link: other.link, title: other.title, source: other.source }]));
}

/** A found item with what decided its place. */
export interface Explained {
    title: string;
    source: string;
    link: string;
    publishedOn: Day;
    is: Standing;
    /** What the scorer gave it, and what is left of that now that it has aged. */
    score: number;
    fadedScore: number;
    category: string;
    why: string;
    /** The names of the user's likes and dislikes it matched; null from a prompt that does not ask. */
    likes: string[] | null;
    dislikes: string[] | null;
    /** The better item it was left out as repeating. */
    repeats: { title: string; source: string } | null;
    /** Those the user follows who have read it, by name. */
    readBy: string[];
}

/**
 * The best scored `limit` of what a search for `words` finds, each with where it stands and what put it there, and
 * whether there are more.
 */
export async function explain(
    database: Orm,
    username: string,
    words: readonly string[],
    now: Date,
    limit: number,
): Promise<{ items: Explained[]; more: boolean }> {
    const { matches, stands } = await matching(database, username, words, now);
    const first = matches.slice(0, limit);
    const better = await repeated(database, username, first);
    const readBy = await readers(
        database,
        username,
        first.map(({ id }) => id),
    );
    return {
        items: first.flatMap((row): Explained[] => {
            const stand = stands.get(row.id);
            if (stand === undefined) {
                return [];
            }
            const other = row.duplicateOf === null ? undefined : better.get(row.duplicateOf);
            return [
                {
                    title: row.title,
                    source: row.source,
                    link: row.link,
                    publishedOn: row.publishedOn,
                    is: stand.is,
                    score: row.score,
                    fadedScore: faded(row, now),
                    category: row.category,
                    why: row.why,
                    likes: row.likes,
                    dislikes: row.dislikes,
                    repeats: other === undefined ? null : { title: other.title, source: other.source },
                    readBy: readBy(row.id),
                },
            ];
        }),
        more: matches.length > limit,
    };
}

/**
 * Every scored item whose title, summary or source's name holds each of `words`, whatever became of it, in the reading
 * view's sections and each in the reading view's order: what made the cut, best scored first; what was left out or has
 * aged out, by reason and then score; what the user read and what they would not, each latest first. Letters match
 * whatever their case. Unlike the reading view it reaches back past the days that one reads, and an open cluster's
 * versions are each listed.
 */
export async function search(database: Orm, username: string, words: readonly string[], now: Date): Promise<Found> {
    const { matches, versions, stands, isCapped } = await matching(database, username, words, now);
    const at = (where: Standing): typeof matches => matches.filter((row) => stands.get(row.id)?.is === where);
    const all = {
        madeCut: at('madeCut'),
        out: [...at('leftOut'), ...at('agedOut')].toSorted((first, second) => second.score - first.score),
        read: latestFirst(at('read'), stands),
        skipped: latestFirst(at('skipped'), stands),
    };
    const madeCut = all.madeCut.slice(0, SECTION_MAX);
    const out = all.out.slice(0, SECTION_MAX);
    const read = all.read.slice(0, SECTION_MAX);
    const skipped = all.skipped.slice(0, SECTION_MAX);

    const byId = await repeated(database, username, out);
    const idsOf = versionIds(versions);
    const readBy = await readers(
        database,
        username,
        [...madeCut, ...out, ...read, ...skipped].map(({ id }) => id),
    );
    const closed = (found: readonly Shut[]): ClosedItem[] =>
        found.map((row) => ({
            id: row.id,
            ids: idsOf(row),
            link: row.link,
            title: row.title,
            source: row.source,
            publishedOn: row.publishedOn,
            state: row.state,
            closedAt: row.closedAt,
            readBy: readBy(row.id),
        }));

    return {
        items: madeCut.map((row) => ({
            id: row.id,
            ids: idsOf(row),
            link: row.link,
            title: row.title,
            source: row.source,
            publishedOn: row.publishedOn,
            readBy: readBy(row.id),
        })),
        leftOut: byReason(
            out.map((row): LeftOutItem => {
                const isLow = row.score < CUT;
                return {
                    reason: isLow ? row.category : AGED_OUT,
                    id: row.id,
                    ids: idsOf(row),
                    link: row.link,
                    title: row.title,
                    source: row.source,
                    publishedOn: row.publishedOn,
                    why: isLow ? row.why : '',
                    duplicateOf: (isLow && row.duplicateOf !== null ? byId.get(row.duplicateOf) : undefined) ?? null,
                    readBy: readBy(row.id),
                };
            }),
            await dislikesOf(database, username),
        ),
        read: closed(read),
        skipped: closed(skipped),
        more: isCapped || Object.values(all).some((section) => section.length > SECTION_MAX),
    };
}

/** A match the user closed. */
interface Shut {
    id: string;
    link: string;
    title: string;
    source: string;
    publishedOn: Day;
    state: ItemState;
    closedAt: Moment;
    clusterId: number | null;
}

/**
 * `found`, which the user closed, the latest closed first, each as `stands` has it. A cluster is one row, as it is in
 * the closed lists: the best scored of its versions that matched, which `found` has first.
 */
function latestFirst(found: readonly Omit<Shut, 'state' | 'closedAt'>[], stands: ReadonlyMap<string, Stand>): Shut[] {
    const clusters = new Set<number>();
    return found
        .flatMap((row): Shut[] => {
            const stand = stands.get(row.id);
            if (
                stand === undefined ||
                (stand.is !== 'read' && stand.is !== 'skipped') ||
                stand.closedAt === null ||
                (row.clusterId !== null && clusters.has(row.clusterId))
            ) {
                return [];
            }
            if (row.clusterId !== null) {
                clusters.add(row.clusterId);
            }
            return [{ ...row, state: stand.is, closedAt: stand.closedAt }];
        })
        .toSorted(
            (first, second) => second.closedAt.localeCompare(first.closedAt) || second.id.localeCompare(first.id),
        );
}
