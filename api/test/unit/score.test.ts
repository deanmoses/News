import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { type ScorableItem, scoreBatch } from '../../src/pipeline/score';

const ITEMS: ScorableItem[] = [
    { id: 'a', source: 'Paper', kind: 'read', publishedOn: '2001-06-01', title: 'A bridge', summary: 'Opens.' },
    { id: 'b', source: 'Show', kind: 'listen', publishedOn: '2001-06-02', title: 'A canal', summary: '' },
];

function row(id: string, score: number): object {
    return { id, score, category: score >= 50 ? 'keep' : 'Other', topic: 'Science', reason: 'A reason.' };
}

/** What scoreBatch makes of `row(id, score)`. */
function scored(id: string, score: number): object {
    return { ...row(id, score), duplicateOf: null };
}

/** A client whose one request is answered with `text`, and the mock that records the request. */
function client(text: string, stopReason = 'end_turn') {
    const create = vi.fn<(body: Anthropic.MessageCreateParamsNonStreaming) => Promise<unknown>>(async () => ({
        stop_reason: stopReason,
        content: [{ type: 'text', text }],
        usage: { input_tokens: 120, output_tokens: 30 },
    }));
    return { create, client: { messages: { create } } as unknown as Pick<Anthropic, 'messages'> };
}

describe(scoreBatch, () => {
    it('shows the model what the reader sees of each item', async () => {
        const { create, client: api } = client(JSON.stringify({ items: [] }));

        await scoreBatch(api, 'The prompt.', ITEMS);

        const [body] = create.mock.calls[0] ?? [];
        expect(body).toMatchObject({
            model: 'claude-haiku-5-5',
            system: [{ type: 'text', text: 'The prompt.', cache_control: { type: 'ephemeral' } }],
        });
        expect(body?.messages[0]?.content).toBe(
            'Score these 2 items.\n\n' +
                'id: a\nsource: Paper\nformat: article\ndate: 2001-06-01\nheadline: A bridge\nsummary: Opens.\n\n' +
                'id: b\nsource: Show\nformat: podcast\ndate: 2001-06-02\nheadline: A canal\nsummary: ',
        );
    });

    it('answers the scores and what the request used', async () => {
        const { client: api } = client(JSON.stringify({ items: [row('a', 72), row('b', 31)] }));

        const result = await scoreBatch(api, 'The prompt.', ITEMS);

        expect(result).toStrictEqual({
            scores: [scored('a', 72), scored('b', 31)],
            stopped: null,
            inputTokens: 120,
            cacheWriteTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 30,
        });
    });

    it('drops an id it did not ask about, keeps one answer per item and holds a score to 0 to 100', async () => {
        const { client: api } = client(JSON.stringify({ items: [row('a', 140), row('zz', 60), row('a', 55)] }));

        const { scores } = await scoreBatch(api, 'The prompt.', ITEMS);

        expect(scores).toStrictEqual([scored('a', 55)]);
        expect(
            (await scoreBatch(client(JSON.stringify({ items: [row('b', 140)] })).client, '', ITEMS)).scores,
        ).toStrictEqual([scored('b', 100)]);
    });

    it('keeps the item a duplicate repeats only when it is another item of the batch', async () => {
        const duplicate = (of: string, category = 'Duplicate'): object => ({
            ...row('b', 45),
            category,
            duplicate_of: of,
        });
        const answer = async (of: string, category?: string): Promise<unknown> =>
            (await scoreBatch(client(JSON.stringify({ items: [duplicate(of, category)] })).client, '', ITEMS))
                .scores[0];

        await expect(answer('a')).resolves.toMatchObject({ category: 'Duplicate', duplicateOf: 'a' });
        await expect(answer('b')).resolves.toMatchObject({ duplicateOf: null });
        await expect(answer('zz')).resolves.toMatchObject({ duplicateOf: null });
        await expect(answer('a', 'Other')).resolves.toMatchObject({ duplicateOf: null });
    });

    it.each([
        { name: 'declined', text: '', stopReason: 'refusal', stopped: 'refusal' },
        { name: 'cut short', text: '{"items": [', stopReason: 'max_tokens', stopped: 'max_tokens' },
        { name: 'not JSON', text: 'Sorry.', stopReason: 'end_turn', stopped: 'an answer that does not fit the schema' },
        {
            name: 'a category it was not offered',
            text: JSON.stringify({ items: [{ ...row('a', 60), category: 'Weather' }] }),
            stopReason: 'end_turn',
            stopped: 'an answer that does not fit the schema',
        },
    ])('scores nothing when the answer is $name', async ({ text, stopReason, stopped }) => {
        const result = await scoreBatch(client(text, stopReason).client, 'The prompt.', ITEMS);

        expect(result).toMatchObject({ scores: [], stopped });
    });
});
