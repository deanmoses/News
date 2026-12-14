import type Anthropic from '@anthropic-ai/sdk';
import { asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { chunks, pooled } from './pool';
import { readPreferences } from './preferences';
import { scoringPrompt } from './prompt';
import { BATCH_SIZE, SCORING_MODEL, type ScorableItem, scoreBatch } from './score';

/** Requests to the model in flight at once. */
const CONCURRENCY = 4;
/** Rows per insert. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;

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
 * what the page shows holds still. A batch that fails leaves its items as they were for the next run.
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
    const current = await readPreferences(database);
    if (current === null) {
        return { ...outcome, stopped: ['no preferences are loaded'] };
    }
    const system = scoringPrompt(current.preferences, today);

    const scoreAndStore = async (batch: ScorableItem[]): Promise<void> => {
        try {
            const result = await scoreBatch(client, system, batch);
            outcome.inputTokens += result.inputTokens;
            outcome.cacheWriteTokens += result.cacheWriteTokens;
            outcome.cacheReadTokens += result.cacheReadTokens;
            outcome.outputTokens += result.outputTokens;
            if (result.stopped !== null) {
                outcome.stopped.push(result.stopped);
            }
            for (const rows of chunks(result.scores, ROWS_PER_INSERT)) {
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
