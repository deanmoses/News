import type { Moment } from '@news/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { addUsers, connect, publishApp, useTool } from '../mcp';
import { close, item, sources } from '../reading-view';

describe('finding items', () => {
    const TOOL = 'find_stories';
    let ada = '';
    let grace = '';

    beforeEach(async () => {
        await sources();
        await addUsers('grace');
        publishApp();
        ({ access_token: ada } = await connect('ada', 'read'));
        ({ access_token: grace } = await connect('grace', 'read'));
    });

    it('says where each stands, its score and why, the best scored first', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Canal shown', reason: 'On a canal.' });
        await item('aaaaaaaaa2', 1, 30, { title: 'Canal left out', category: 'Opinion', reason: 'A column.' });
        await item('aaaaaaaaa3', 1, 99, { title: 'Canal aged out', seenAt: '2020-01-01T00:00:00.000Z' as Moment });
        await item('aaaaaaaaa4', 2, 40, { title: 'Canal again', category: 'Duplicate', duplicateOf: 'aaaaaaaaa1' });
        await item('aaaaaaaaa5', 1, 90, { title: 'Bridge' });

        const { text } = await useTool(ada, TOOL, { words: 'canal' });

        expect(JSON.parse(text)).toMatchObject({
            items: [
                { title: 'Canal aged out', place: 'aged out', score: 99 },
                {
                    title: 'Canal shown',
                    kind: 'read',
                    place: 'made the cut',
                    score: 70,
                    fadedScore: 70,
                    why: 'On a canal.',
                },
                {
                    place: 'left out',
                    leftOutAs: 'Duplicate',
                    repeats: { title: 'Canal shown', source: 'Paper' },
                },
                { place: 'left out', leftOutAs: 'Opinion', why: 'A column.' },
            ],
            more: false,
        });
    });

    it('says what whoever signed in closed, and nobody else', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Canal', users: ['ada', 'grace'] });
        await close('aaaaaaaaa1', 1);

        const adas = await useTool(ada, TOOL, { words: 'canal' });
        const graces = await useTool(grace, TOOL, { words: 'canal' });

        expect(JSON.parse(adas.text)).toMatchObject({ items: [{ place: 'closed as read' }] });
        expect(JSON.parse(graces.text)).toMatchObject({ items: [{ place: 'made the cut' }] });
    });

    it('finds nothing that is only another user’s', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Canal' });

        const { text } = await useTool(grace, TOOL, { words: 'canal' });

        expect(JSON.parse(text)).toMatchObject({ items: [] });
    });

    it('says when there are more than it answers', async () => {
        for (const number of Array.from({ length: 16 }, (_, index) => index + 10)) {
            await item(`aaaaaaaa${String(number)}`, 1, 60, { title: 'Canal' });
        }

        const { text } = await useTool(ada, TOOL, { words: 'canal' });

        expect(JSON.parse(text)).toMatchObject({ more: true });
        expect(JSON.parse(text)).toHaveProperty('items.length', 15);
    });

    it('refuses too little to look for, and says what it wants', async () => {
        await expect(useTool(ada, TOOL, { words: 'a' })).resolves.toStrictEqual({
            text: 'Give from 2 to 100 characters to look for',
            isError: true,
        });
    });
});
