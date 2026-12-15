import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { formerJudge } from '../../src/pipeline/former';
import type { ScoringPreferences } from '../../src/pipeline/prompt';
import { type ScorableItem, judgeFor, scoreItem } from '../../src/pipeline/score';

const ITEM: ScorableItem = {
    id: 'a',
    source: 'Paper',
    kind: 'listen',
    publishedOn: '2001-06-01',
    title: 'A bridge',
    summary: 'Opens.',
};

const PREFERENCES: ScoringPreferences = {
    about: 'Reads slowly.',
    sourceStances: [{ source: 'A Comic', stance: 'exempt' }],
    interests: [
        { name: 'Bridges', description: 'Built.', strength: 'priority' },
        { name: 'Lighthouses', description: 'Kept.', strength: 'boost', endsOn: '2001-05-01' },
    ],
    exclusions: [
        { name: 'Sport', description: 'Scores.' },
        { name: 'Weather', description: 'Forecasts.' },
    ],
    styleRules: [],
    examples: [],
};
const JUDGE = judgeFor(PREFERENCES, '2001-06-01');

function answer(score: number, fields: object = {}): object {
    return {
        form: 'article',
        exclusions: [],
        interests: ['Bridges'],
        topic: 'Science',
        reason: `Scored ${String(score)}.`,
        score,
        ...fields,
    };
}

function replied(text: string, stopReason = 'end_turn'): object {
    return {
        stop_reason: stopReason,
        content: [{ type: 'text', text }],
        usage: { input_tokens: 120, output_tokens: 30 },
    };
}

/** A client that answers each request with the next of `replies`, throwing one that is an error. */
function client(...replies: readonly (object | Error)[]) {
    const left = [...replies];
    const create = vi.fn<(body: Anthropic.MessageCreateParamsNonStreaming) => Promise<unknown>>(async () => {
        const next = left.shift();
        if (next === undefined || next instanceof Error) {
            throw next ?? new Error('asked too often');
        }
        return next;
    });
    return { create, client: { messages: { create } } as unknown as Pick<Anthropic, 'messages'> };
}

/** What three answers alike make of `item`. */
async function judged(said: object, item = ITEM): Promise<unknown> {
    const reply = replied(JSON.stringify(said));
    return (await scoreItem(client(reply, reply, reply).client, JUDGE, item)).judged;
}

describe(scoreItem, () => {
    it('shows the model what the reader sees of the item, three times', async () => {
        const reply = replied(JSON.stringify(answer(72)));
        const { create, client: api } = client(reply, reply, reply);

        const { usage } = await scoreItem(api, JUDGE, ITEM);

        expect(create.mock.calls).toHaveLength(3);
        const [body] = create.mock.calls[0] ?? [];
        expect(body).toMatchObject({
            model: 'claude-haiku-5-5',
            system: [{ type: 'text', text: JUDGE.system, cache_control: { type: 'ephemeral' } }],
        });
        expect(body?.messages[0]?.content).toBe(
            'Score this item.\n\nid: a\nsource: Paper\nformat: podcast\ndate: 2001-06-01\nheadline: A bridge\nsummary: Opens.',
        );
        expect(usage).toStrictEqual({ inputTokens: 360, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 90 });
    });

    it('keeps the whole of the answer with the middle score', async () => {
        const replies = [answer(66), answer(28, { form: 'teaser' }), answer(68)].map((said) =>
            replied(JSON.stringify(said)),
        );

        await expect(scoreItem(client(...replies).client, JUDGE, ITEM)).resolves.toMatchObject({
            stopped: null,
            judged: {
                score: 66,
                category: 'keep',
                topic: 'Science',
                reason: 'Scored 66.',
                form: 'article',
                likes: ['Bridges'],
                dislikes: [],
            },
        });
    });

    it('makes do with the answers that came, taking the lower of two', async () => {
        const [high, low] = [replied(JSON.stringify(answer(70))), replied(JSON.stringify(answer(40)))];

        await expect(scoreItem(client(high, new Error('overloaded'), low).client, JUDGE, ITEM)).resolves.toMatchObject({
            judged: { score: 40, category: 'Lower ranked' },
        });
        await expect(
            scoreItem(client(replied('', 'refusal'), high, replied('Sorry.')).client, JUDGE, ITEM),
        ).resolves.toMatchObject({ judged: { score: 70 }, stopped: null });
    });

    it('throws when a request did and none was answered well, since it may be next time', async () => {
        const api = client(replied('', 'refusal'), new Error('overloaded'), replied('', 'refusal')).client;

        await expect(scoreItem(api, JUDGE, ITEM)).rejects.toThrow('overloaded');
    });

    it.each([
        { name: 'declined', reply: replied('', 'refusal'), stopped: 'refusal' },
        { name: 'cut short', reply: replied('{"form": ', 'max_tokens'), stopped: 'max_tokens' },
        { name: 'not JSON', reply: replied('Sorry.'), stopped: 'an answer that does not fit the schema' },
        {
            name: 'a form it was not offered',
            reply: replied(JSON.stringify(answer(60, { form: 'sonnet' }))),
            stopped: 'an answer that does not fit the schema',
        },
    ])('judges nothing when every answer is $name', async ({ reply, stopped }) => {
        await expect(scoreItem(client(reply, reply, reply).client, JUDGE, ITEM)).resolves.toMatchObject({
            judged: null,
            stopped,
        });
    });
});

describe(judgeFor, () => {
    it('leaves out what matches a dislike, whatever it scored, under the one that fits best', async () => {
        await expect(judged(answer(81, { exclusions: ['Weather', 'Sport', 'Weather'] }))).resolves.toMatchObject({
            score: 49,
            category: 'Weather',
            dislikes: ['Weather', 'Sport'],
        });
        await expect(judged(answer(12, { exclusions: ['Sport'] }))).resolves.toMatchObject({ score: 12 });
    });

    it('holds a score to the scale and drops a name the reader does not have', async () => {
        await expect(
            judged(answer(140, { interests: ['Lighthouses', 'Canals'], exclusions: ['Canals'] })),
        ).resolves.toMatchObject({ score: 100, category: 'keep', likes: [], dislikes: [] });
    });

    it('always shows what comes from a source the reader is always shown', async () => {
        const comic = { ...ITEM, source: 'A Comic' };

        await expect(judged(answer(8, { exclusions: ['Sport'] }), comic)).resolves.toMatchObject({
            score: 50,
            category: 'keep',
            dislikes: [],
        });
        await expect(judged(answer(77), comic)).resolves.toMatchObject({ score: 77 });
    });

    it('offers the model the names the reader has, and no empty list of them', () => {
        expect(JUDGE.schema).toMatchObject({
            properties: {
                exclusions: { items: { enum: ['Sport', 'Weather'] } },
                interests: { items: { enum: ['Bridges'] } },
            },
        });
        expect(judgeFor({ ...PREFERENCES, exclusions: [] }, '2001-06-01').schema).toMatchObject({
            properties: { exclusions: { items: { type: 'string' } } },
        });
    });
});

describe(formerJudge, () => {
    it('asks once, and keeps the reason of its own list', async () => {
        const said = { category: 'Opinion or column', topic: 'Science', reason: 'A column.', score: 30 };
        const { create, client: api } = client(replied(JSON.stringify(said)));

        const { judged: found } = await scoreItem(api, formerJudge(PREFERENCES, '2001-06-01'), ITEM);

        expect(create.mock.calls).toHaveLength(1);
        expect(found).toStrictEqual({ ...said, form: null, likes: null, dislikes: null });
    });
});
