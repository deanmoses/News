import type { Found, Standing } from '@news/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { isShort } from '../pipeline/feed';
import { KEEP, faded } from './layout';

/** How many items a search answers. */
const FOUND_MAX = 100;
/**
 * How many matches are read to pick those from, best scored first. A search that matches more can miss a closed item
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

/** Where an item sorts among what a search found: lower comes first. */
function rank(state: string | null, standing: Standing): number {
    if (state === 'read') {
        return 1;
    }
    if (state === 'skipped') {
        return 2;
    }
    return standing === 'page' ? 0 : 3;
}

/**
 * Every scored item whose title, summary or source's name holds each of `words`, whatever became of it: on the page,
 * closed, left out or long faded. Letters match whatever their case. What is on the page comes first, then what the
 * reader read, then what they would not, then the rest, each best scored first.
 */
export async function search(database: Orm, words: readonly string[], now: Date): Promise<Found> {
    const { item, itemState, score, source, storyItem } = schema;
    const rows = await database
        .select({
            id: item.id,
            link: item.link,
            title: item.title,
            source: source.name,
            publishedOn: item.publishedOn,
            state: itemState.state,
            score: score.score,
            category: score.category,
            cadence: source.cadence,
            seenAt: item.createdAt,
            storyId: storyItem.storyId,
        })
        .from(item)
        .innerJoin(score, eq(score.itemId, item.id))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(itemState, eq(itemState.itemId, item.id))
        .leftJoin(storyItem, eq(storyItem.itemId, item.id))
        .where(
            and(
                ...words.map((word) => {
                    const pattern = anywhere(word);
                    return sql`(${item.title} LIKE ${pattern} ESCAPE '\\' OR ${item.summary} LIKE ${pattern} ESCAPE '\\' OR ${source.name} LIKE ${pattern} ESCAPE '\\')`;
                }),
            ),
        )
        .orderBy(desc(score.score), item.id)
        .limit(READ_MAX)
        .all();
    const ranked = rows
        // Shorts collected before the pipeline began leaving them out.
        .filter((row) => !isShort(row.link))
        .map((row) => {
            const shown: Standing = faded(row, now) < KEEP ? 'faded' : 'page';
            const standing: Standing = row.score < KEEP ? 'leftOut' : shown;
            return { ...row, standing, rank: rank(row.state, standing) };
        })
        .toSorted((first, second) => first.rank - second.rank || second.score - first.score);
    const best = ranked.slice(0, FOUND_MAX);

    const stories = [...new Set(best.map((row) => row.storyId).filter((storyId) => storyId !== null))];
    const versions =
        stories.length === 0
            ? []
            : await database
                  .select({ id: storyItem.itemId, storyId: storyItem.storyId })
                  .from(storyItem)
                  .where(inArray(storyItem.storyId, stories))
                  .all();
    const byStory = Map.groupBy(versions, (version) => version.storyId);

    return {
        items: best.map(({ id, link, title, source: from, publishedOn, state, standing, category, storyId }) => ({
            id,
            ids: storyId === null ? [id] : (byStory.get(storyId) ?? []).map((version) => version.id).toSorted(),
            link,
            title,
            source: from,
            publishedOn,
            state,
            standing,
            reason: standing === 'leftOut' ? category : '',
        })),
        more: ranked.length > FOUND_MAX || rows.length === READ_MAX,
    };
}
