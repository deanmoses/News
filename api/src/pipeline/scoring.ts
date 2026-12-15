import type Anthropic from '@anthropic-ai/sdk';
import { asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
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

/**
 * Scores every item that has no score against the preferences as they are now, and stores the scores. An item with a
 * score is scored again only when its source is named, as after a change to the preferences that bears on it; otherwise
 * what the page shows holds still. A request that fails leaves its items as they were for the next run.
 *
 * @param today - The day of the run, as `2001-06-15`.
 * @param rescoreSources - The names of the sources whose items are all scored again.
 */
export async function scoreItems(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    today: string,
    rescoreSources: readonly string[] = [],
): Promise<ScoringOutcome> {
    const { item, score, source } = schema;
    const unscored: ScorableItem[] = await database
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
        .where(or(isNull(score.itemId), inArray(source.name, [...rescoreSources])))
        .orderBy(asc(item.id))
        .all();
    const outcome: ScoringOutcome = {
        scored: 0,
        unscored: unscored.length,
        stopped: [],
        inputTokens: 0,
        cacheWriteTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
    };
    if (unscored.length === 0) {
        return outcome;
    }
    const current = await scoringVersion(database);
    if (current === null) {
        return { ...outcome, stopped: ['no preferences are set'] };
    }
    const system = scoringPrompt(current.preferences, today);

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
    const judge = async (batch: readonly ScorableItem[]): Promise<ItemScore[]> => {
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

    const scoreAndStore = async (batch: ScorableItem[]): Promise<void> => {
        try {
            const scores = await judge(batch);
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
                outcome.scored += inserted.length;
            }
        } catch (error) {
            outcome.stopped.push(error instanceof Error ? error.message : String(error));
        }
    };
    // The first request goes alone, so that it has stored the prompt before the rest ask for it.
    const [first, ...rest] = chunks(unscored, BATCH_SIZE);
    if (first !== undefined) {
        await scoreAndStore(first);
    }
    await pooled(rest, CONCURRENCY, scoreAndStore);
    return { ...outcome, unscored: unscored.length - outcome.scored };
}
