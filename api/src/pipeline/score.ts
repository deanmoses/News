import type Anthropic from '@anthropic-ai/sdk';
import type { SourceKind } from '@news/shared';
import * as valibot from 'valibot';

// Scores a batch of items against the reader's preferences, as the Python prototype did: one request, answered as JSON
// the API holds to a schema.

/** The model that scores, and the one for an occasional check against a stronger model. */
export const SCORING_MODEL = 'claude-haiku-5-5';

/** How many items go in one request. */
export const BATCH_SIZE = 30;

/** `keep`, or why an item is left out. */
const CATEGORIES = [
    'keep',
    'US politics or government',
    'Upcoming election',
    'Routine foreign politics',
    'Specialist or developer-only',
    'Daily briefing or same-week reaction',
    'Round-up or anthology',
    'Entertainment or pop culture',
    'Opinion or column',
    'Markets and finance',
    'Crime or violence',
    'Fluff, promo or housekeeping',
    'Alarmist or bad-news framing',
    'Newsletter teaser',
    'Duplicate',
    'Lower ranked',
    'Other',
] as const;

/** The category of an item that covers the same story as a better one in its batch. */
const DUPLICATE = 'Duplicate';

/** The subject areas, which the page's layout uses to keep a mix. */
const TOPICS = [
    'AI',
    'Science',
    'Progress',
    'World affairs',
    'Companies and business',
    'Technology',
    'Cities and urban design',
    'Society and ideas',
    'Other',
] as const;

/** What the API is told to answer with. */
const ANSWER_SCHEMA = {
    type: 'object',
    properties: {
        items: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    id: { type: 'string' },
                    score: { type: 'integer' },
                    category: { type: 'string', enum: CATEGORIES },
                    topic: { type: 'string', enum: TOPICS },
                    reason: { type: 'string' },
                    duplicate_of: { type: 'string' },
                },
                required: ['id', 'score', 'category', 'topic', 'reason', 'duplicate_of'],
                additionalProperties: false,
            },
        },
    },
    required: ['items'],
    additionalProperties: false,
};

const ANSWER = valibot.object({
    items: valibot.array(
        valibot.object({
            id: valibot.string(),
            score: valibot.pipe(valibot.number(), valibot.integer()),
            category: valibot.picklist(CATEGORIES),
            topic: valibot.picklist(TOPICS),
            reason: valibot.string(),
            duplicate_of: valibot.optional(valibot.string(), ''),
        }),
    ),
});

/** `keep`, or why an item asked about alone is left out: it has no batch to repeat another item of. */
const CATEGORIES_ALONE = CATEGORIES.filter((category) => category !== DUPLICATE);

/**
 * What the API is told to answer with about one item asked alone. The score comes last, so that the model has said
 * whether the item is left out, and what it offers, before it puts a number on it.
 */
const ANSWER_ALONE_SCHEMA = {
    type: 'object',
    properties: {
        category: { type: 'string', enum: CATEGORIES_ALONE },
        topic: { type: 'string', enum: TOPICS },
        reason: { type: 'string' },
        score: { type: 'integer' },
    },
    required: ['category', 'topic', 'reason', 'score'],
    additionalProperties: false,
};

const ANSWER_ALONE = valibot.object({
    category: valibot.picklist(CATEGORIES_ALONE),
    topic: valibot.picklist(TOPICS),
    reason: valibot.string(),
    score: valibot.pipe(valibot.number(), valibot.integer()),
});

/** What the scorer is shown of an item: what the reader sees before deciding to click. */
export interface ScorableItem {
    id: string;
    source: string;
    kind: SourceKind;
    /** The day it was published, as `2001-06-15`. */
    publishedOn: string;
    title: string;
    summary: string;
}

/** The scorer's judgment of one item. */
export interface ItemScore {
    id: string;
    /** 0 to 100; 50 or more is eligible for the page. */
    score: number;
    category: string;
    topic: string;
    reason: string;
    /** For a duplicate, the item in the same batch that covers its story better; otherwise null. */
    duplicateOf: string | null;
}

/** A batch's scores, and what the request used. */
export interface BatchResult {
    /** One per item the model answered for; an item it skipped has none and is scored on a later run. */
    scores: ItemScore[];
    /** Why the batch has no scores, when the model stopped for any reason but finishing. */
    stopped: string | null;
    /** Input paid for in full: the items, and the prompt when it was neither stored nor read from store. */
    inputTokens: number;
    /** The prompt when this request stored it for the ones after, at 1.25 times the price of input. */
    cacheWriteTokens: number;
    /** The prompt when it was read from store, at a tenth of the price. */
    cacheReadTokens: number;
    outputTokens: number;
}

const FORMAT_NAMES: Record<SourceKind, string> = { read: 'article', watch: 'video', listen: 'podcast' };

/** An item as a request lists it. */
export function listing(item: ScorableItem): string {
    return [
        `id: ${item.id}`,
        `source: ${item.source}`,
        `format: ${FORMAT_NAMES[item.kind]}`,
        `date: ${item.publishedOn}`,
        `headline: ${item.title}`,
        `summary: ${item.summary}`,
    ].join('\n');
}

/** What a request to the scoring model used. */
type Usage = Pick<BatchResult, 'inputTokens' | 'cacheWriteTokens' | 'cacheReadTokens' | 'outputTokens'>;

/** A request's answer as the text the model wrote, or why it has none, and what the request used. */
async function answered(
    client: Pick<Anthropic, 'messages'>,
    system: string,
    content: string,
    answerSchema: Record<string, unknown>,
    model: string,
): Promise<{ text: string | undefined; stopped: string | null; usage: Usage }> {
    const response = await client.messages.create({
        model,
        max_tokens: 16_000,
        // The prompt is the same for every request of a run, so the API stores it on the first and reads it back
        // for the rest, for five minutes from its last use.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content }],
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: answerSchema } },
    });
    const usage = {
        inputTokens: response.usage.input_tokens,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        outputTokens: response.usage.output_tokens,
    };
    if (response.stop_reason !== 'end_turn') {
        return { text: undefined, stopped: response.stop_reason ?? 'no stop reason', usage };
    }
    return { text: response.content.find((block) => block.type === 'text')?.text, stopped: null, usage };
}

const UNFIT = 'an answer that does not fit the schema';

/**
 * Scores one batch. An answer that is cut short, declined, or not what the schema asks for scores nothing, so its items
 * stay unscored for the next run instead of being stored wrong.
 *
 * @param system - The scoring prompt, from scoringPrompt().
 */
export async function scoreBatch(
    client: Pick<Anthropic, 'messages'>,
    system: string,
    batch: readonly ScorableItem[],
    model: string = SCORING_MODEL,
): Promise<BatchResult> {
    const { text, stopped, usage } = await answered(
        client,
        system,
        `Score these ${String(batch.length)} items.\n\n${batch.map(listing).join('\n\n')}`,
        ANSWER_SCHEMA,
        model,
    );
    if (stopped !== null) {
        return { scores: [], stopped, ...usage };
    }
    const answer = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), ANSWER), text);
    if (!answer.success) {
        return { scores: [], stopped: UNFIT, ...usage };
    }

    const wanted = new Set(batch.map((item) => item.id));
    const scores = new Map<string, ItemScore>();
    for (const { duplicate_of: other, ...row } of answer.output.items) {
        if (wanted.has(row.id)) {
            const duplicateOf = row.category === DUPLICATE && other !== row.id && wanted.has(other) ? other : null;
            scores.set(row.id, { ...row, score: Math.min(100, Math.max(0, row.score)), duplicateOf });
        }
    }
    return { scores: [...scores.values()], stopped: null, ...usage };
}

/**
 * Scores one item in a request of its own, which only a trial asks for: the daily run scores in batches. Its score
 * owes nothing to what else happened to be asked about with it.
 *
 * @param system - The prompt for an item asked alone, from scoringPromptAlone().
 */
export async function scoreAlone(
    client: Pick<Anthropic, 'messages'>,
    system: string,
    item: ScorableItem,
    model: string = SCORING_MODEL,
): Promise<BatchResult> {
    const { text, stopped, usage } = await answered(
        client,
        system,
        `Score this item.\n\n${listing(item)}`,
        ANSWER_ALONE_SCHEMA,
        model,
    );
    if (stopped !== null) {
        return { scores: [], stopped, ...usage };
    }
    const answer = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), ANSWER_ALONE), text);
    if (!answer.success) {
        return { scores: [], stopped: UNFIT, ...usage };
    }
    const score = Math.min(100, Math.max(0, answer.output.score));
    return { scores: [{ ...answer.output, id: item.id, score, duplicateOf: null }], stopped: null, ...usage };
}
