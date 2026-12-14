import type { ClosedItem, Found, ItemState } from '@news/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { canOpen, opensAt } from './link';
import { isShort } from '../pipeline/feed';
import { KEEP } from './layout';
import { AGED_OUT, type LeftOutItem, byReason } from './left-out';
import { type Stand, type Standing, standings } from './standing';

/** How many items a search answers in each of the page's sections. */
const SECTION_MAX = 100;
/**
 * How many matches are read to fill those from, best scored first. A search that matches more can miss a closed item
 * that scored below all of them, which only a word in nearly every item would do.
 */
const READ_MAX = 500;
const QUERY_MIN = 2;
const QUERY_MAX = 100;
const WORDS_MAX = 6;

/** The words of a search, or undefined when `query` is too short or too long to be one. Words past the sixth are dropped. */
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

/**
 * Every scored item whose title, summary or source's name holds each of `words`, whatever became of it, in the page's
 * sections and each in the page's order: what is on the page, best scored first; what was left out or has aged out, by
 * reason and then score; what the reader read and what they would not, each latest first. Letters match whatever their
 * case. Unlike the page it reaches back past the days the page reads, and an open story's versions are each named.
 */
export async function search(database: Orm, words: readonly string[], now: Date): Promise<Found> {
    const { item, itemState, score, source, storyItem } = schema;
    const holds = and(
        ...words.map((word) => {
            const pattern = anywhere(word);
            return sql`(${item.title} LIKE ${pattern} ESCAPE '\\' OR ${item.summary} LIKE ${pattern} ESCAPE '\\' OR ${source.name} LIKE ${pattern} ESCAPE '\\')`;
        }),
    );
    const rows = await database
        .select({
            id: item.id,
            link: opensAt,
            title: item.title,
            source: source.name,
            publishedOn: item.publishedOn,
            state: itemState.state,
            closedAt: itemState.updatedAt,
            score: score.score,
            category: score.category,
            why: score.reason,
            duplicateOf: score.duplicateOf,
            cadence: source.cadence,
            seenAt: item.createdAt,
            storyId: storyItem.storyId,
        })
        .from(item)
        .innerJoin(score, eq(score.itemId, item.id))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(itemState, eq(itemState.itemId, item.id))
        .leftJoin(storyItem, eq(storyItem.itemId, item.id))
        .where(and(holds, canOpen))
        .orderBy(desc(score.score), item.id)
        .limit(READ_MAX)
        .all();
    // Shorts collected before the pipeline began leaving them out.
    const matches = rows.filter((row) => !isShort(row.link));
    // Every version of the stories found, matched or not: a story closes as one, and each is named in `ids`.
    const versions = matches.some((row) => row.storyId !== null)
        ? await database
              .select({
                  id: item.id,
                  score: score.score,
                  cadence: source.cadence,
                  seenAt: item.createdAt,
                  storyId: storyItem.storyId,
                  state: itemState.state,
                  closedAt: itemState.updatedAt,
              })
              .from(storyItem)
              .innerJoin(item, eq(item.id, storyItem.itemId))
              .innerJoin(score, eq(score.itemId, item.id))
              .innerJoin(source, eq(source.id, item.sourceId))
              .leftJoin(itemState, eq(itemState.itemId, item.id))
              .where(
                  sql`${storyItem.storyId} IN (
                      SELECT found_story.story_id FROM story_item found_story
                      JOIN item ON item.id = found_story.item_id
                      JOIN source ON source.id = item.source_id
                      JOIN score ON score.item_id = item.id
                      WHERE ${holds}
                  )`,
              )
              .all()
        : [];
    const stands = standings([...matches.filter((row) => row.storyId === null), ...versions], now);
    const at = (where: Standing): typeof matches => matches.filter((row) => stands.get(row.id)?.is === where);
    const all = {
        page: at('page'),
        out: [...at('leftOut'), ...at('agedOut')].toSorted((first, second) => second.score - first.score),
        read: latestFirst(at('read'), stands),
        skipped: latestFirst(at('skipped'), stands),
    };
    const page = all.page.slice(0, SECTION_MAX);
    const out = all.out.slice(0, SECTION_MAX);
    const read = all.read.slice(0, SECTION_MAX);
    const skipped = all.skipped.slice(0, SECTION_MAX);

    const better = [...new Set(out.map((row) => row.duplicateOf).filter((id) => id !== null))];
    const others =
        better.length === 0
            ? []
            : await database
                  .select({ id: item.id, link: opensAt, title: item.title, source: source.name })
                  .from(item)
                  .innerJoin(source, eq(source.id, item.sourceId))
                  .where(inArray(item.id, better))
                  .all();
    const byStory = Map.groupBy(versions, (version) => version.storyId);
    const byId = new Map(others.map(({ id, ...other }) => [id, other]));
    const idsOf = (row: { id: string; storyId: number | null }): string[] =>
        row.storyId === null ? [row.id] : (byStory.get(row.storyId) ?? []).map((version) => version.id).toSorted();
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
        }));

    return {
        items: page.map((row) => ({
            id: row.id,
            ids: idsOf(row),
            link: row.link,
            title: row.title,
            source: row.source,
            publishedOn: row.publishedOn,
        })),
        leftOut: byReason(
            out.map((row): LeftOutItem => {
                const isLow = row.score < KEEP;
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
                };
            }),
        ),
        read: closed(read),
        skipped: closed(skipped),
        more: rows.length === READ_MAX || Object.values(all).some((section) => section.length > SECTION_MAX),
    };
}

/** A match the reader closed. */
interface Shut {
    id: string;
    link: string;
    title: string;
    source: string;
    publishedOn: string;
    state: ItemState;
    closedAt: string;
    storyId: number | null;
}

/**
 * `found`, which the reader closed, the latest closed first, each as `stands` has it. A story is one row, as it is in
 * the page's list: the best scored of its versions that matched, which `found` has first.
 */
function latestFirst(found: readonly Omit<Shut, 'state' | 'closedAt'>[], stands: ReadonlyMap<string, Stand>): Shut[] {
    const stories = new Set<number>();
    return found
        .flatMap((row): Shut[] => {
            const stand = stands.get(row.id);
            if (
                stand === undefined ||
                (stand.is !== 'read' && stand.is !== 'skipped') ||
                stand.closedAt === null ||
                (row.storyId !== null && stories.has(row.storyId))
            ) {
                return [];
            }
            if (row.storyId !== null) {
                stories.add(row.storyId);
            }
            return [{ ...row, state: stand.is, closedAt: stand.closedAt }];
        })
        .toSorted(
            (first, second) => second.closedAt.localeCompare(first.closedAt) || second.id.localeCompare(first.id),
        );
}
