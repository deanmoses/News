import type Anthropic from '@anthropic-ai/sdk';
import { type SQL, and, asc, count, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { seenSince } from '../page/layout';
import { scoringVersion } from '../settings/version';
import { chunks, pooled } from './pool';
import { scoringPrompt } from './prompt';
import { BATCH_SIZE, type BatchResult, type ItemScore, SCORING_MODEL, type ScorableItem, scoreBatch } from './score';

/** Requests to the model in flight at once. */
const CONCURRENCY = 4;
/** Rows per insert. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;

/** The reason an item is left out when the model would not score it even alone. */
const UNSCORABLE = 'Could not be scored';

/** What a run's scoring did. */
export interface ScoringOutcome {
    scored: number;
    /** Items the run meant to score and did not, which the next run tries again if they have no score. */
    unscored: number;
    /** Why each batch that scored nothing did so. */
    stopped: string[];
    /** What the requests used, as BatchResult counts it. */
    inputTokens: number;
    cacheWriteTokens: number;
    cacheReadTokens: number;
    outputTokens: number;
}

/** Which items that have a score are scored again. */
export interface Rescore {
    /** The names of sources whose items are all scored again, as after a change to their stance. */
    sources?: readonly string[] | undefined;
    /**
     * Whether everything the page could still show is scored again, as after a change to an interest, an exclusion or a
     * style rule: every item young enough to reach the page that the reader has not closed, the ones left out included,
     * since the change may bring one in.
     */
    page?: boolean | undefined;
}

/** The items `rescore` names, as a condition on `item` joined to `source` and to the item's state. */
export function rescored({ sources = [], page = false }: Rescore, now: Date): SQL | undefined {
    const { item, itemState, source } = schema;
    return or(
        inArray(source.name, [...sources]),
        page ? and(gte(item.createdAt, seenSince(now)), isNull(itemState.itemId)) : undefined,
    );
}

/** How many items `rescore` would score again, so that what it costs can be said before it is asked for. */
export async function countRescored(database: Orm, rescore: Rescore, now: Date): Promise<number> {
    const { item, itemState, source } = schema;
    const counted = await database
        .select({ items: count() })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(itemState, eq(itemState.itemId, item.id))
        .where(rescored(rescore, now) ?? sql`false`)
        .get();
    return counted?.items ?? 0;
}

/** What scoring has done before it asks about any of `unscored` items. */
function nothingScored(unscored: number): ScoringOutcome {
    return {
        scored: 0,
        unscored,
        stopped: [],
        inputTokens: 0,
        cacheWriteTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
    };
}

/** The items `condition` picks, as the scorer is shown them. The condition is on `item` joined to its source, score and state. */
export async function scorable(database: Orm, condition: SQL | undefined): Promise<ScorableItem[]> {
    const { item, itemState, score, source } = schema;
    return database
        .select({
            id: item.id,
            source: source.name,
            kind: source.kind,
            publishedOn: item.publishedOn,
            title: item.title,
            summary: item.summary,
        })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(score, eq(score.itemId, item.id))
        .leftJoin(itemState, eq(itemState.itemId, item.id))
        .where(condition)
        .orderBy(asc(item.id))
        .all();
}

/**
 * Scores every item that has no score against the preferences as they are now, and stores the scores. An item with a
 * score is scored again only when `rescore` names it, as after a change to the preferences that bears on it; otherwise
 * what the page shows holds still. A request that fails leaves its items as they were for the next run.
 *
 * @param now - The moment of the run.
 */
export async function scoreItems(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    now: Date,
    rescore: Rescore = {},
): Promise<ScoringOutcome> {
    const { score } = schema;
    const unscored = await scorable(database, or(isNull(score.itemId), rescored(rescore, now)));
    if (unscored.length === 0) {
        return nothingScored(0);
    }
    const current = await scoringVersion(database);
    if (current === null) {
        return { ...nothingScored(unscored.length), stopped: ['no preferences are set'] };
    }
    const system = scoringPrompt(current.preferences, now.toISOString().slice(0, 10));
    return judge(client, system, unscored, async (scores) => {
        let stored = 0;
        for (const rows of chunks(scores, ROWS_PER_INSERT)) {
            const inserted = await database
                .insert(score)
                .values(
                    rows.map(({ id, ...judgment }) => ({
                        ...judgment,
                        itemId: id,
                        model: SCORING_MODEL,
                        preferencesVersionId: current.versionId,
                    })),
                )
                .onConflictDoUpdate({
                    target: score.itemId,
                    set: {
                        score: sql`excluded.score`,
                        category: sql`excluded.category`,
                        topic: sql`excluded.topic`,
                        reason: sql`excluded.reason`,
                        duplicateOf: sql`excluded.duplicate_of`,
                        model: sql`excluded.model`,
                        preferencesVersionId: sql`excluded.preferences_version_id`,
                        updatedAt: schema.NOW,
                    },
                })
                .returning({ itemId: score.itemId });
            stored += inserted.length;
        }
        return stored;
    });
}

/**
 * Asks the model about `items` in batches under the prompt `system`, and hands each batch's scores to `store`, which
 * answers how many it stored. A request that fails scores nothing and is named in what this answers.
 */
export async function judge(
    client: Pick<Anthropic, 'messages'>,
    system: string,
    items: readonly ScorableItem[],
    store: (scores: readonly ItemScore[]) => Promise<number>,
): Promise<ScoringOutcome> {
    const outcome = nothingScored(items.length);
    const ask = async (batch: readonly ScorableItem[]): Promise<BatchResult> => {
        const result = await scoreBatch(client, system, batch);
        outcome.inputTokens += result.inputTokens;
        outcome.cacheWriteTokens += result.cacheWriteTokens;
        outcome.cacheReadTokens += result.cacheReadTokens;
        outcome.outputTokens += result.outputTokens;
        return result;
    };

    /**
     * A batch's scores. When the model stops a whole request, which one item in it can bring about, each item is asked
     * alone, so the rest are not held back with it. An item the model stops at even alone is left out for good, as an
     * item in doubt is. If every item stops alone as well, the trouble is not an item's: nothing is scored, and the
     * next run tries again.
     */
    const judged = async (batch: readonly ScorableItem[]): Promise<ItemScore[]> => {
        const together = await ask(batch);
        if (together.stopped === null) {
            return together.scores;
        }
        const alone = batch.length > 1 ? await pooled(batch, CONCURRENCY, async (one) => ask([one])) : [];
        if (alone.every((result) => result.stopped !== null)) {
            outcome.stopped.push(together.stopped);
            return [];
        }
        return alone.flatMap((result, index) => {
            const stoppedAt = batch[index];
            if (result.stopped === null || stoppedAt === undefined) {
                return result.scores;
            }
            outcome.stopped.push(`${result.stopped}: left out "${stoppedAt.title}"`);
            return [
                {
                    id: stoppedAt.id,
                    score: 0,
                    category: UNSCORABLE,
                    topic: 'Other',
                    reason: `The scoring model stopped at it: ${result.stopped}.`,
                    duplicateOf: null,
                },
            ];
        });
    };

    const scoreAndStore = async (batch: readonly ScorableItem[]): Promise<void> => {
        try {
            const stored = await store(await judged(batch));
            outcome.scored += stored;
        } catch (error) {
            outcome.stopped.push(error instanceof Error ? error.message : String(error));
        }
    };
    // The first request goes alone, so that it has stored the prompt before the rest ask for it.
    const [first, ...rest] = chunks(items, BATCH_SIZE);
    if (first !== undefined) {
        await scoreAndStore(first);
    }
    await pooled(rest, CONCURRENCY, scoreAndStore);
    return { ...outcome, unscored: items.length - outcome.scored };
}
