import type Anthropic from '@anthropic-ai/sdk';
import { type SQL, and, asc, count, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { seenSince } from '../reading-view/layout';
import { readers } from '../settings/feeds';
import { scoringVersion } from '../settings/version';
import { chunks, pooled } from './pool';
import { scoringPromptAlone } from './prompt';
import {
    BATCH_SIZE,
    type BatchResult,
    type ItemScore,
    SCORING_MODEL,
    type ScorableItem,
    scoreAlone,
    scoreBatch,
} from './score';

/** Requests to the model in flight at once. */
const CONCURRENCY = 4;
/** The same when each asks about one item, which answers sooner and is a small part of a batch's work. */
const CONCURRENCY_ALONE = 8;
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
     * The reader whose reading view is scored again, as after a change to an interest, an exclusion or a style rule:
     * every item young enough to make the cut that they have not closed, the ones left out included, since the change
     * may bring one in.
     */
    readingView?: string | undefined;
}

/** The items `rescore` names, as a condition on `item` joined to `source`. */
export function rescored({ sources = [], readingView: reader }: Rescore, now: Date): SQL | undefined {
    const { item, source } = schema;
    const isOpen = sql`NOT EXISTS (
        SELECT 1 FROM item_state closed WHERE closed.item_id = ${item.id} AND closed.username = ${reader}
    )`;
    return or(
        inArray(source.name, [...sources]),
        reader === undefined ? undefined : and(gte(item.createdAt, seenSince(now)), isOpen),
    );
}

/** How many items `rescore` would score again, so that what it costs can be said before it is asked for. */
export async function countRescored(database: Orm, rescore: Rescore, now: Date): Promise<number> {
    const { item, source } = schema;
    const counted = await database
        .select({ items: count() })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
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

/**
 * The items `condition` picks, as the scorer is shown them. The condition is on `item` joined to its source and
 * score.
 */
export async function scorable(database: Orm, condition: SQL | undefined): Promise<ScorableItem[]> {
    const { item, score, source } = schema;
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
        .where(condition)
        .orderBy(asc(item.id))
        .all();
}

/**
 * Scores every item that has no score against the preferences as they are now, each in a request of its own, and
 * stores the scores. An item with a
 * score is scored again only when `rescore` names it, as after a change to the preferences that bears on it; otherwise
 * what the reading view shows holds still. A request that fails leaves its items as they were for the next run.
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
    // Scores are everyone's until they belong to each reader, and are made by the first reader's preferences.
    const [reader] = await readers(database);
    const current = reader === undefined ? null : await scoringVersion(database, reader);
    if (current === null) {
        return { ...nothingScored(unscored.length), stopped: ['no preferences are set'] };
    }
    const system = scoringPromptAlone(current.preferences, now.toISOString().slice(0, 10));
    return judge(
        client,
        system,
        unscored,
        async (scores) => {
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
        },
        true,
    );
}

/**
 * Asks the model about `items` under the prompt `system`, and hands their scores to `store` a batch at a time, which
 * answers how many it stored. A request that fails scores nothing and is named in what this answers.
 *
 * @param alone - Whether every item is asked about in a request of its own, under a prompt written for that, as the
 * daily run does, or a batch to a request, which only a trial comparing the two ways asks for.
 */
export async function judge(
    client: Pick<Anthropic, 'messages'>,
    system: string,
    items: readonly ScorableItem[],
    store: (scores: readonly ItemScore[]) => Promise<number>,
    alone = false,
): Promise<ScoringOutcome> {
    const outcome = nothingScored(items.length);
    const counted = (result: BatchResult): BatchResult => {
        outcome.inputTokens += result.inputTokens;
        outcome.cacheWriteTokens += result.cacheWriteTokens;
        outcome.cacheReadTokens += result.cacheReadTokens;
        outcome.outputTokens += result.outputTokens;
        return result;
    };
    const askOne = async (one: ScorableItem): Promise<BatchResult> =>
        counted(await (alone ? scoreAlone(client, system, one) : scoreBatch(client, system, [one])));

    /**
     * The scores of a batch whose items are each asked alone. An item the model stops at alone is left out for good,
     * as an item in doubt is. If every item stops, the trouble is not an item's: nothing is scored, `otherwise` or the
     * first reason is given for it, and the next run tries again.
     */
    const judgedAlone = async (batch: readonly ScorableItem[], otherwise?: string): Promise<ItemScore[]> => {
        // When every request is for one item, the batch's first goes before the rest, so that the first of a run has
        // stored the prompt before the others ask for it.
        const [first, ...rest] = alone ? batch : [];
        const results =
            first === undefined
                ? await pooled(batch, CONCURRENCY, askOne)
                : [await askOne(first), ...(await pooled(rest, CONCURRENCY_ALONE, askOne))];
        if (results.every((result) => result.stopped !== null)) {
            outcome.stopped.push(otherwise ?? results[0]?.stopped ?? 'nothing was asked');
            return [];
        }
        return results.flatMap((result, index) => {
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

    /**
     * A batch's scores. When the model stops a whole request, which one item in it can bring about, each item is asked
     * alone, so the rest are not held back with it.
     */
    const judged = async (batch: readonly ScorableItem[]): Promise<ItemScore[]> => {
        if (alone) {
            return judgedAlone(batch);
        }
        const together = counted(await scoreBatch(client, system, batch));
        if (together.stopped === null) {
            return together.scores;
        }
        return judgedAlone(batch.length > 1 ? batch : [], together.stopped);
    };

    const scoreAndStore = async (batch: readonly ScorableItem[]): Promise<void> => {
        try {
            const stored = await store(await judged(batch));
            outcome.scored += stored;
        } catch (error) {
            outcome.stopped.push(error instanceof Error ? error.message : String(error));
        }
    };
    // The first batch goes alone, so that its first request has stored the prompt before the rest ask for it. Items
    // asked alone are still judged and stored a batch at a time, one batch after another, since each batch's requests
    // are already abreast.
    const [first, ...rest] = chunks(items, BATCH_SIZE);
    if (first !== undefined) {
        await scoreAndStore(first);
    }
    await pooled(rest, alone ? 1 : CONCURRENCY, scoreAndStore);
    return { ...outcome, unscored: items.length - outcome.scored };
}
