import type Anthropic from '@anthropic-ai/sdk';
import type { SourceKind } from '@news/shared';
import * as valibot from 'valibot';
import { CUT } from '../reading-view/layout';
import { FORMS, type ScoringPreferences, currentLikes, scoringPrompt, sourcesWith } from './prompt';

// Scores one item against a reader's preferences: a request of its own, answered as JSON the API holds to a schema,
// and asked more than once where one answer is not steady enough.

/** The model that scores, and the one for an occasional check against a stronger model. */
export const SCORING_MODEL = 'claude-haiku-5-5';

/**
 * How many times each item is asked about. Two askings disagree on whether about one item in twelve makes the cut, now
 * and then by forty points, and the middle of three does not follow the stray one.
 */
const ASKINGS = 3;

/** The category of an item that is shown, and of one that is only not good enough. */
const KEEP = 'keep';
const LOWER_RANKED = 'Lower ranked';

/** The subject areas, which the reading view's layout uses to keep a mix. */
export const TOPICS = [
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

/** The scorer's judgment of an item. */
export interface Judgment {
    /** 0 to 100; 50 or more makes the cut. */
    score: number;
    /** `keep`, or the reason it is left out: the dislike that fits best, or that it is only not good enough. */
    category: string;
    topic: string;
    reason: string;
    /** The kind of piece it is, and the names of the reader's likes and dislikes it matched; null from the former prompt. */
    form: string | null;
    likes: string[] | null;
    dislikes: string[] | null;
}

export type ItemScore = Judgment & { id: string };

/** How an item is judged: what the model is told, what it must answer with, and how the answer is read. */
export interface Judge {
    system: string;
    /** The JSON schema the API holds the answer to. */
    schema: Record<string, unknown>;
    /** How many times each item is asked about; the middle score's answer stands. */
    askings: number;
    /** The judgment an answer gives of an item, or null when it does not fit the schema. */
    read: (answer: unknown, item: ScorableItem) => Judgment | null;
}

/** `judged` with its score held to the scale. */
export function judgment(judged: Judgment): Judgment {
    return { ...judged, score: Math.min(100, Math.max(0, judged.score)) };
}

/** A list of any of `names`, which the API takes no empty enum for. */
function anyOf(names: readonly string[]): Record<string, unknown> {
    return { type: 'array', items: names.length === 0 ? { type: 'string' } : { type: 'string', enum: names } };
}

const ANSWER = valibot.object({
    form: valibot.picklist(Object.keys(FORMS)),
    exclusions: valibot.array(valibot.string()),
    interests: valibot.array(valibot.string()),
    topic: valibot.picklist(TOPICS),
    reason: valibot.string(),
    score: valibot.pipe(valibot.number(), valibot.integer()),
});

/**
 * Judges an item for a reader by the scoring prompt. What the prompt asks for is also held to here: an item that
 * matches a dislike never makes the cut, and one from a source the reader is always shown always does.
 *
 * @param today - The day of the scoring, as `2001-06-15`.
 */
export function judgeFor(preferences: ScoringPreferences, today: string): Judge {
    const likes = currentLikes(preferences, today).map(({ name }) => name);
    const dislikes = preferences.exclusions.map(({ name }) => name);
    const always = new Set(sourcesWith(preferences, 'exempt'));
    const among = (names: readonly string[], said: readonly string[]): string[] =>
        [...new Set(said)].filter((name) => names.includes(name));
    return {
        system: scoringPrompt(preferences, today),
        // The score comes last, so that the model has said what the piece is before it puts a number on it.
        schema: {
            type: 'object',
            properties: {
                form: { type: 'string', enum: Object.keys(FORMS) },
                exclusions: anyOf(dislikes),
                interests: anyOf(likes),
                topic: { type: 'string', enum: TOPICS },
                reason: { type: 'string' },
                score: { type: 'integer' },
            },
            required: ['form', 'exclusions', 'interests', 'topic', 'reason', 'score'],
            additionalProperties: false,
        },
        askings: ASKINGS,
        read: (answer, item) => {
            const said = valibot.safeParse(ANSWER, answer);
            if (!said.success) {
                return null;
            }
            const { form, topic, reason } = said.output;
            const isAlways = always.has(item.source);
            const disliked = isAlways ? [] : among(dislikes, said.output.exclusions);
            const given = isAlways ? Math.max(CUT, said.output.score) : said.output.score;
            const score = disliked.length === 0 ? given : Math.min(CUT - 1, given);
            return judgment({
                score,
                category: disliked[0] ?? (score >= CUT ? KEEP : LOWER_RANKED),
                topic,
                reason,
                form,
                likes: among(likes, said.output.interests),
                dislikes: disliked,
            });
        },
    };
}

/** What requests to the scoring model used. */
export interface Usage {
    /** Input paid for in full: the item, and the prompt when it was neither stored nor read from store. */
    inputTokens: number;
    /** The prompt when a request stored it for the ones after, at 1.25 times the price of input. */
    cacheWriteTokens: number;
    /** The prompt when it was read from store, at a tenth of the price. */
    cacheReadTokens: number;
    outputTokens: number;
}

/** What asking about an item came to: its judgment, or why it has none, and what the requests used. */
export type Asked = { usage: Usage } & ({ judged: Judgment; stopped: null } | { judged: null; stopped: string });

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

const JSON_TEXT = valibot.pipe(valibot.string(), valibot.parseJson());

/**
 * Asks about an item once. An answer that is cut short, declined, or not what the schema asks for judges nothing,
 * rather than being stored wrong.
 */
async function askOnce(client: Pick<Anthropic, 'messages'>, judge: Judge, item: ScorableItem): Promise<Asked> {
    const response = await client.messages.create({
        model: SCORING_MODEL,
        max_tokens: 16_000,
        // The prompt is the same for every request of a run, so the API stores it on the first and reads it back
        // for the rest, for five minutes from its last use.
        system: [{ type: 'text', text: judge.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: `Score this item.\n\n${listing(item)}` }],
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: judge.schema } },
    });
    const usage = {
        inputTokens: response.usage.input_tokens,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        outputTokens: response.usage.output_tokens,
    };
    if (response.stop_reason !== 'end_turn') {
        return { judged: null, stopped: response.stop_reason ?? 'no stop reason', usage };
    }
    const said = valibot.safeParse(JSON_TEXT, response.content.find((block) => block.type === 'text')?.text);
    const judged = said.success ? judge.read(said.output, item) : null;
    return judged === null
        ? { judged, stopped: 'an answer that does not fit the schema', usage }
        : { judged, stopped: null, usage };
}

/** What several requests used between them. */
export function total(usages: readonly Usage[]): Usage {
    const sum = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
    for (const usage of usages) {
        sum.inputTokens += usage.inputTokens;
        sum.cacheWriteTokens += usage.cacheWriteTokens;
        sum.cacheReadTokens += usage.cacheReadTokens;
        sum.outputTokens += usage.outputTokens;
    }
    return sum;
}

/**
 * Scores one item, as often as `judge` asks, by the answer with the middle score: the lower of two when one of three
 * did not come. It is the whole of that answer, so that its reason goes with its score.
 *
 * @throws What the API threw, when no request was answered at all.
 */
export async function scoreItem(client: Pick<Anthropic, 'messages'>, judge: Judge, item: ScorableItem): Promise<Asked> {
    const tries = await Promise.allSettled(
        Array.from({ length: judge.askings }, async () => askOnce(client, judge, item)),
    );
    const answers = tries.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []));
    const usage = total(answers.map((answer) => answer.usage));
    const judgments = answers
        .flatMap(({ judged }) => (judged === null ? [] : [judged]))
        .toSorted((first, second) => first.score - second.score);
    const judged = judgments[Math.floor((judgments.length - 1) / 2)];
    if (judged !== undefined) {
        return { judged, stopped: null, usage };
    }
    const failed = tries.find((one) => one.status === 'rejected');
    // One that threw may answer next time, so the item is not taken for one the model will not judge.
    if (failed !== undefined) {
        throw failed.reason;
    }
    return { judged: null, stopped: answers[0]?.stopped ?? 'nothing was asked', usage };
}
