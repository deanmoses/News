import type Anthropic from '@anthropic-ai/sdk';
import type { SourceKind } from '@news/shared';
import * as valibot from 'valibot';

// Scores a batch of items against the reader's preferences, as the Python prototype did: one request, answered as JSON
// the API holds to a schema.

/** The model that scores, and the one for an occasional check against a stronger model. */
export const SCORING_MODEL = 'claude-haiku-5-5';

/** How hard the model thinks before it scores. */
export type Effort = NonNullable<NonNullable<Anthropic.MessageCreateParams['output_config']>['effort']>;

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

/**
 * Scores one batch. An answer that is cut short, declined, or not what the schema asks for scores nothing, so its items
 * stay unscored for the next run instead of being stored wrong.
 *
 * @param system - The scoring prompt, from scoringPrompt().
 * @param effort - Medium unless given; score:compare tries others.
 */
export async function scoreBatch(
    client: Pick<Anthropic, 'messages'>,
    system: string,
    batch: readonly ScorableItem[],
    model: string = SCORING_MODEL,
    effort: Effort = 'medium',
): Promise<BatchResult> {
    const response = await client.messages.create({
        model,
        max_tokens: 16_000,
        // The prompt is the same for every request of a run, so the API stores it on the first and reads it back
        // for the rest, for five minutes from its last use.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [
            {
                role: 'user',
                content: `Score these ${String(batch.length)} items.\n\n${batch.map(listing).join('\n\n')}`,
            },
        ],
        output_config: { effort, format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
    });
    const usage = {
        inputTokens: response.usage.input_tokens,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        outputTokens: response.usage.output_tokens,
    };
    if (response.stop_reason !== 'end_turn') {
        return { scores: [], stopped: response.stop_reason ?? 'no stop reason', ...usage };
    }

    const text = response.content.find((block) => block.type === 'text')?.text;
    const answer = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), ANSWER), text);
    if (!answer.success) {
        return { scores: [], stopped: 'an answer that does not fit the schema', ...usage };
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
