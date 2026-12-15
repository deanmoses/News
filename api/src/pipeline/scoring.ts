import type { WorkflowStep } from 'cloudflare:workers';
import type Anthropic from '@anthropic-ai/sdk';
import { type SQL, and, asc, count, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { seenSince } from '../reading-view/layout';
import { readers } from '../settings/feeds';
import { scoringVersion } from '../settings/version';
import { chunks, pooled } from './pool';
import { formerJudge } from './former';
import type { ScoringPreferences } from './prompt';
import {
    type Asked,
    type ItemScore,
    type Judge,
    SCORING_MODEL,
    type ScorableItem,
    type Usage,
    judgeFor,
    scoreItem,
    total,
} from './score';

/** Requests to the model in flight at once, or a few more: an item asked about several times is asked all at once. */
const REQUESTS_AT_ONCE = 8;
/** How many items are judged before their scores are stored. */
const ITEMS_PER_STORE = 30;
/** Rows per insert. D1 takes at most 100 bound values in a statement, and a score has 11. */
export const ROWS_PER_INSERT = 9;

/**
 * How many items one Workflow step scores: two minutes of work or so. Cloudflare ended steps that scored everything at
 * about a thousand seconds, with no more than "internal workflows error", and a step that is tried again pays for all
 * its items again.
 */
export const ITEMS_PER_STEP = 90;
/** A step that scores. Scoring keeps a failed request to itself, so this is for what goes wrong around it. */
const SCORING_STEP = { retries: { limit: 3, delay: '30 seconds' }, timeout: '10 minutes' } as const;

/** The reason an item is left out when the model would not score it even alone. */
const UNSCORABLE = 'Could not be scored';

/** What a run's scoring did. */
export interface ScoringOutcome extends Usage {
    scored: number;
    /** Items the run meant to score and did not, which the next run tries again if they have no score. */
    unscored: number;
    /** Why each request that scored nothing did so. */
    stopped: string[];
}

/** Which items that have a score are scored again. */
export interface Rescore {
    /** The names of sources whose items are all scored again, as after a change to their stance. */
    sources?: readonly string[] | undefined;
    /**
     * The reader whose reading view is scored again, as after a change to the text about them, an interest or an exclusion:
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
 * Has `scoreSome` score the items of `ids`, as many Workflow steps as they take, one after another, and adds up what
 * the steps did. With no items it is still one step, which scores nothing.
 */
export async function scoreInSteps(
    step: WorkflowStep,
    ids: readonly string[],
    scoreSome: (some: readonly string[]) => Promise<ScoringOutcome>,
): Promise<ScoringOutcome> {
    const outcomes: ScoringOutcome[] = [];
    for (const some of ids.length === 0 ? [[]] : chunks(ids, ITEMS_PER_STEP)) {
        outcomes.push(await step.do('score', SCORING_STEP, async () => scoreSome(some)));
    }
    return {
        ...total(outcomes),
        scored: outcomes.reduce((sum, { scored }) => sum + scored, 0),
        unscored: outcomes.reduce((sum, { unscored }) => sum + unscored, 0),
        stopped: outcomes.flatMap(({ stopped }) => stopped),
    };
}

/** The ids of the items `condition` picks, which is on `item` joined to its source and score. */
export async function idsOf(database: Orm, condition: SQL | undefined): Promise<string[]> {
    const { item, score, source } = schema;
    const rows = await database
        .select({ id: item.id })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(score, eq(score.itemId, item.id))
        .where(condition)
        .orderBy(asc(item.id))
        .all();
    return rows.map(({ id }) => id);
}

/**
 * The items a run scores: every one that has no score, and one that has only when `rescore` names it, as after a change
 * to the preferences that bears on it. Otherwise what the reading view shows holds still.
 *
 * @param now - The moment of the run.
 */
export async function toScore(database: Orm, now: Date, rescore: Rescore = {}): Promise<string[]> {
    return idsOf(database, or(isNull(schema.score.itemId), rescored(rescore, now)));
}

/** The items of `ids`, as the scorer is shown them. */
export async function scorable(database: Orm, ids: readonly string[]): Promise<ScorableItem[]> {
    const { item, source } = schema;
    return (
        database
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
            // As one value, since D1 takes at most 100 in a statement.
            .where(sql`${item.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`)
            .orderBy(asc(item.id))
            .all()
    );
}

/**
 * Scores the items of `ids` against the preferences as they are now, each in requests of its own, and stores the
 * scores over any they had. A request that fails leaves its item as it was for the next run.
 *
 * @param now - The moment of the run.
 */
export async function scoreItems(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    now: Date,
    ids: readonly string[],
): Promise<ScoringOutcome> {
    const { score } = schema;
    const unscored = await scorable(database, ids);
    if (unscored.length === 0) {
        return nothingScored(0);
    }
    // Scores are everyone's until they belong to each reader, and are made by the first reader's preferences.
    const [reader] = await readers(database);
    const current = reader === undefined ? null : await scoringVersion(database, reader);
    if (current === null) {
        return { ...nothingScored(unscored.length), stopped: ['no preferences are set'] };
    }
    return scoreEach(client, judgeOf(current.preferences, now), unscored, async (scores) => {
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
                        // Scoring finds no duplicates now; what an earlier way of it found goes with its score.
                        duplicateOf: null,
                        form: sql`excluded.form`,
                        likes: sql`excluded.likes`,
                        dislikes: sql`excluded.dislikes`,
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

/** How an item is judged for a reader: by the scoring prompt, or the former one while they have no text about them. */
export function judgeOf(preferences: ScoringPreferences, now: Date): Judge {
    const today = now.toISOString().slice(0, 10);
    return preferences.about === undefined ? formerJudge(preferences, today) : judgeFor(preferences, today);
}

/**
 * Asks the model about `items`, each in requests of its own, and hands their scores to `store` some at a time, which
 * answers how many it stored. A request that fails scores nothing and is named in what this answers.
 */
export async function scoreEach(
    client: Pick<Anthropic, 'messages'>,
    judge: Judge,
    items: readonly ScorableItem[],
    store: (scores: readonly ItemScore[]) => Promise<number>,
): Promise<ScoringOutcome> {
    const outcome = nothingScored(items.length);
    const askOne = async (one: ScorableItem): Promise<Asked> => scoreItem(client, judge, one);
    const atOnce = Math.ceil(REQUESTS_AT_ONCE / judge.askings);

    /**
     * The scores of some items. One the model stops at is left out for good, as an item in doubt is. If every one
     * stops, the trouble is not an item's: nothing is scored, the first reason is given for it, and the next run
     * tries again.
     */
    const judged = async (some: readonly ScorableItem[]): Promise<ItemScore[]> => {
        // The first goes before the rest, so that the prompt is stored before the others ask for it.
        const [first, ...rest] = some;
        const answers = first === undefined ? [] : [await askOne(first), ...(await pooled(rest, atOnce, askOne))];
        const { inputTokens, cacheWriteTokens, cacheReadTokens, outputTokens } = total([
            outcome,
            ...answers.map(({ usage }) => usage),
        ]);
        Object.assign(outcome, { inputTokens, cacheWriteTokens, cacheReadTokens, outputTokens });
        if (answers.every((answer) => answer.judged === null)) {
            outcome.stopped.push(answers[0]?.stopped ?? 'nothing was asked');
            return [];
        }
        return some.flatMap((one, index): ItemScore[] => {
            const answer = answers[index];
            if (answer === undefined) {
                return [];
            }
            if (answer.judged !== null) {
                return [{ ...answer.judged, id: one.id }];
            }
            outcome.stopped.push(`${answer.stopped}: left out "${one.title}"`);
            return [
                {
                    id: one.id,
                    score: 0,
                    category: UNSCORABLE,
                    topic: 'Other',
                    reason: `The scoring model stopped at it: ${answer.stopped}.`,
                    form: null,
                    likes: null,
                    dislikes: null,
                },
            ];
        });
    };

    // Judged and stored some at a time, one lot after another, so that what is paid for is kept if the rest fails.
    for (const some of chunks(items, ITEMS_PER_STORE)) {
        try {
            const stored = await store(await judged(some));
            outcome.scored += stored;
        } catch (error) {
            outcome.stopped.push(error instanceof Error ? error.message : String(error));
        }
    }
    return { ...outcome, unscored: items.length - outcome.scored };
}
