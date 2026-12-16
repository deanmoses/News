import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { GROUPING_PROMPT, askGroups } from '../../src/pipeline/group';
import type { ScorableItem } from '../../src/pipeline/score';

const ITEMS: ScorableItem[] = [
    { id: 'a', source: 'Paper', kind: 'read', publishedOn: '2001-06-01', title: 'A bridge', summary: 'x'.repeat(250) },
    { id: 'b', source: 'Show', kind: 'watch', publishedOn: '2001-06-02', title: 'The bridge opens', summary: '' },
    { id: 'c', source: 'Letter', kind: 'read', publishedOn: '2001-06-03', title: 'A canal', summary: 'Dug.' },
    { id: 'd', source: 'Paper', kind: 'read', publishedOn: '2001-06-03', title: 'Canals', summary: 'Dug.' },
];

/** A client whose one request is answered with `groups`, and the mock that records the request. */
function client(groups: readonly { story: string; ids: string[] }[] | string, stopReason = 'end_turn') {
    const text = typeof groups === 'string' ? groups : JSON.stringify({ groups });
    const create = vi.fn<(body: Anthropic.MessageCreateParamsNonStreaming) => Promise<unknown>>(async () => ({
        stop_reason: stopReason,
        content: [{ type: 'text', text }],
        usage: { input_tokens: 500, output_tokens: 40 },
    }));
    return { create, client: { messages: { create } } as unknown as Pick<Anthropic, 'messages'> };
}

describe(askGroups, () => {
    it('lists every item in one request, with the start of its summary', async () => {
        const { create, client: api } = client([]);

        await askGroups(api, ITEMS.slice(0, 2));

        const [body] = create.mock.calls[0] ?? [];
        expect(body).toMatchObject({ model: 'claude-haiku-5-5', system: GROUPING_PROMPT });
        expect(body?.messages[0]?.content).toBe(
            'Here are 2 items.\n\n' +
                `id: a\nsource: Paper\nformat: article\ndate: 2001-06-01\nheadline: A bridge\nsummary: ${'x'.repeat(200)}\n\n` +
                'id: b\nsource: Show\nformat: video\ndate: 2001-06-02\nheadline: The bridge opens\nsummary: ',
        );
    });

    it('answers the groups and what the request used', async () => {
        const { client: api } = client([
            { story: ' The bridge ', ids: ['a', 'b'] },
            { story: 'Canals', ids: ['c', 'd'] },
        ]);

        await expect(askGroups(api, ITEMS)).resolves.toStrictEqual({
            groups: [
                { label: 'The bridge', ids: ['a', 'b'] },
                { label: 'Canals', ids: ['c', 'd'] },
            ],
            stopped: null,
            inputTokens: 500,
            outputTokens: 40,
        });
    });

    it('drops an id it did not send, and keeps an item in the first group that names it', async () => {
        const { client: api } = client([
            { story: 'The bridge', ids: ['a', 'b', 'zz', 'a'] },
            { story: 'Canals', ids: ['c', 'd', 'b'] },
        ]);

        const { groups } = await askGroups(api, ITEMS);

        expect(groups).toStrictEqual([
            { label: 'The bridge', ids: ['a', 'b'] },
            { label: 'Canals', ids: ['c', 'd'] },
        ]);
    });

    it('passes over a group of fewer than two, and leaves its item for a later group', async () => {
        const { client: api } = client([
            { story: 'A canal', ids: ['c'] },
            { story: 'Canals', ids: ['c', 'd'] },
        ]);

        await expect(askGroups(api, ITEMS)).resolves.toMatchObject({
            groups: [{ label: 'Canals', ids: ['c', 'd'] }],
            stopped: null,
        });
    });

    it('trusts none of an answer that holds more groups of fewer than two than real ones', async () => {
        const { client: api } = client([
            { story: 'The bridge', ids: ['a', 'b'] },
            { story: 'A canal', ids: ['c'] },
            { story: 'Canals', ids: ['d'] },
        ]);

        await expect(askGroups(api, ITEMS)).resolves.toMatchObject({
            groups: [],
            stopped: 'an answer where most groups have fewer than two stories',
            inputTokens: 500,
        });
    });

    it('gives no groups when the model stops early or answers in the wrong shape', async () => {
        const cut = await askGroups(client([{ story: 'The bridge', ids: ['a', 'b'] }], 'max_tokens').client, ITEMS);
        const wrong = await askGroups(client('{"items":[]}').client, ITEMS);

        expect(cut).toMatchObject({ groups: [], stopped: 'max_tokens' });
        expect(wrong).toMatchObject({ groups: [], stopped: 'an answer that does not fit the schema' });
    });
});
