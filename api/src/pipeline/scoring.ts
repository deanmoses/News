import type Anthropic from '@anthropic-ai/sdk';
import { asc, eq, isNull } from 'drizzle-orm';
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
    /** Items still without a score, which the next run tries again. */
    unscored: number;
    /** Why each batch that scored nothing did so. */
    stopped: string[];
    inputTokens: number;
    outputTokens: number;
}

/**
 * Scores every item that has no score against the preferences as they are now, and stores the scores. An item with a
 * score is never scored again here, so what the page shows holds still. A batch that fails leaves its items for the
 * next run.
 *
 * @param today - The day of the run, as `2001-06-15`.
 */
export async function scoreUnscored(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    today: string,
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
        .where(isNull(score.itemId))
        .orderBy(asc(item.id))
        .all();
    const outcome: ScoringOutcome = {
        scored: 0,
        unscored: unscored.length,
        stopped: [],
        inputTokens: 0,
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

    await pooled(chunks(unscored, BATCH_SIZE), CONCURRENCY, async (batch) => {
        try {
            const result = await scoreBatch(client, system, batch);
            outcome.inputTokens += result.inputTokens;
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
                    .onConflictDoNothing()
                    .returning({ itemId: score.itemId });
                outcome.scored += inserted.length;
            }
        } catch (error) {
            outcome.stopped.push(error instanceof Error ? error.message : String(error));
        }
    });
    return { ...outcome, unscored: unscored.length - outcome.scored };
}
