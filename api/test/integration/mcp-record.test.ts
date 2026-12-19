import type { ItemState, Moment, Place } from '@news/shared';
import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { connect, publishApp, useTool } from '../mcp';
import { item, sources } from '../reading-view';

/** Says which likes and dislikes ada's score of `id` matched, and its form. */
async function matched(id: string, likes: string[], dislikes: string[] = [], form = 'article'): Promise<void> {
    const { score } = schema;
    await orm(env.DB)
        .update(score)
        .set({ likes, dislikes, form })
        .where(and(eq(score.itemId, id), eq(score.username, 'ada')));
}

/** Records that `username` closed `id` on the tenth of December 2026, at `second` seconds past eight. */
async function closeAs(
    username: string,
    id: string,
    second: number,
    state: ItemState = 'read',
    place: Place | null = null,
): Promise<void> {
    const at = `2026-12-10T08:00:${String(second).padStart(2, '0')}.000Z` as Moment;
    await orm(env.DB)
        .insert(schema.itemState)
        .values({ username, itemId: id, state, place, createdAt: at, updatedAt: at });
}

/** Records that `username` opened `id` on the eleventh of December 2026, at `second` seconds past eight. */
async function open(username: string, id: string, second: number, place: Place = 'tab'): Promise<void> {
    const at = `2026-12-11T08:00:${String(second).padStart(2, '0')}.000Z` as Moment;
    await orm(env.DB).insert(schema.itemOpen).values({ username, itemId: id, place, createdAt: at, updatedAt: at });
}

/** Makes `ids` versions of one cluster. */
async function cluster(...ids: string[]): Promise<void> {
    const database = orm(env.DB);
    const [made] = await database.insert(schema.cluster).values({ label: 'One event' }).returning();
    await database.insert(schema.clusterItem).values(ids.map((itemId) => ({ itemId, clusterId: made?.id ?? 0 })));
}

let ada = '';
let grace = '';

beforeEach(async () => {
    await sources(['ada', 'grace']);
    publishApp();
    ({ access_token: ada } = await connect('ada', 'read'));
    ({ access_token: grace } = await connect('grace', 'read'));
});

describe('tallying stories', () => {
    const TOOL = 'tally_stories';

    it('counts by source what was collected and what became of it, the most first', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await item('aaaaaaaaa2', 1, 80);
        await item('aaaaaaaaa3', 1, 30);
        await item('aaaaaaaaa4', 1, 20);
        await item('aaaaaaaaa5', 2, 60);
        await closeAs('ada', 'aaaaaaaaa1', 1);
        await closeAs('ada', 'aaaaaaaaa3', 2, 'read', 'left out');
        await closeAs('ada', 'aaaaaaaaa5', 3, 'skipped');
        await open('ada', 'aaaaaaaaa1', 1);
        await open('ada', 'aaaaaaaaa4', 3, 'left out');
        await open('grace', 'aaaaaaaaa2', 4);

        const { text } = await useTool(ada, TOOL, { by: 'source' });

        expect(JSON.parse(text)).toStrictEqual({
            rows: [
                {
                    name: 'Paper',
                    kind: 'read',
                    following: true,
                    collected: 4,
                    madeCut: 2,
                    leftOut: 2,
                    read: 2,
                    skipped: 0,
                    readBelowCut: 1,
                    readFromLeftOut: 1,
                    neverClosed: 1,
                    opened: 2,
                    openedNeverClosed: 1,
                },
                {
                    name: 'Channel',
                    kind: 'watch',
                    following: true,
                    collected: 1,
                    madeCut: 1,
                    leftOut: 0,
                    read: 0,
                    skipped: 1,
                    readBelowCut: 0,
                    readFromLeftOut: 0,
                    neverClosed: 0,
                    opened: 0,
                    openedNeverClosed: 0,
                },
            ],
        });
    });

    it('counts a cluster closed as one once, on the version closed last and best scored', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await item('aaaaaaaaa2', 2, 90);
        await item('aaaaaaaaa3', 3, 60);
        await cluster('aaaaaaaaa1', 'aaaaaaaaa2', 'aaaaaaaaa3');
        await closeAs('ada', 'aaaaaaaaa1', 1);
        await closeAs('ada', 'aaaaaaaaa2', 1);

        const { text } = await useTool(ada, TOOL, { by: 'source' });

        expect(JSON.parse(text)).toMatchObject({
            rows: [
                { name: 'Channel', read: 1, neverClosed: 0 },
                { name: 'Paper', read: 0, neverClosed: 0 },
                { name: 'Show', read: 0, neverClosed: 0 },
            ],
        });
    });

    it('counts by like, a story under each it matched, with those that matched none and those not known apart', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await item('aaaaaaaaa2', 1, 80);
        await item('aaaaaaaaa3', 1, 60);
        await item('aaaaaaaaa4', 1, 55);
        await matched('aaaaaaaaa1', ['Canals', 'Bridges']);
        await matched('aaaaaaaaa2', ['Canals']);
        await matched('aaaaaaaaa3', []);
        await closeAs('ada', 'aaaaaaaaa2', 1, 'skipped');

        const { text } = await useTool(ada, TOOL, { by: 'like' });

        expect(JSON.parse(text)).toMatchObject({
            rows: [
                { name: 'Canals', collected: 2, skipped: 1, neverClosed: 1 },
                { name: 'Bridges', collected: 1, skipped: 0 },
            ],
            matchedNone: { collected: 1 },
            notKnown: { collected: 1 },
        });
    });

    it('counts by subject within one source and the days asked for', async () => {
        await item('aaaaaaaaa1', 1, 70, { seenAt: '2026-12-01T00:00:00.000Z' as Moment });
        await item('aaaaaaaaa2', 1, 70, { seenAt: '2026-12-05T00:00:00.000Z' as Moment });
        await item('aaaaaaaaa3', 2, 70, { seenAt: '2026-12-05T00:00:00.000Z' as Moment });

        const { text } = await useTool(ada, TOOL, {
            by: 'subject',
            source: 'paper',
            since: '2026-12-02',
            until: '2026-12-05',
        });

        expect(JSON.parse(text)).toStrictEqual({
            rows: [expect.objectContaining({ name: 'Topic of aaaaaaaaa2', collected: 1 })],
        });
    });

    it('counts under no source what came only because someone they follow read it', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await orm(env.DB).update(schema.score).set({ throughPeople: true });
        await closeAs('ada', 'aaaaaaaaa1', 1);

        const bySource = await useTool(ada, TOOL, { by: 'source' });
        const bySubject = await useTool(ada, TOOL, { by: 'subject' });

        expect(JSON.parse(bySource.text)).toStrictEqual({ rows: [] });
        expect(JSON.parse(bySubject.text)).toMatchObject({ rows: [{ collected: 1, read: 1 }] });
    });

    it('answers the hundred names with the most stories, and how many more there are', async () => {
        for (const number of Array.from({ length: 101 }, (_, index) => index + 100)) {
            await item(`aaaaaaa${String(number)}`, 1, 60);
        }

        const { text } = await useTool(ada, TOOL, { by: 'subject' });

        expect(JSON.parse(text)).toMatchObject({ moreRows: 1 });
        expect(JSON.parse(text)).toHaveProperty('rows.length', 100);
    });

    it('counts for whoever signed in what is theirs and what they closed, and nobody else’s', async () => {
        await item('aaaaaaaaa1', 1, 70, { users: ['ada', 'grace'] });
        await item('aaaaaaaaa2', 1, 70);
        await closeAs('ada', 'aaaaaaaaa1', 1, 'skipped');

        const adas = await useTool(ada, TOOL, { by: 'source' });
        const graces = await useTool(grace, TOOL, { by: 'source' });

        expect(JSON.parse(adas.text)).toMatchObject({ rows: [{ collected: 2, skipped: 1, neverClosed: 1 }] });
        expect(JSON.parse(graces.text)).toMatchObject({ rows: [{ collected: 1, skipped: 0, neverClosed: 1 }] });
    });

    it('refuses a source nobody has', async () => {
        await expect(useTool(ada, TOOL, { by: 'subject', source: 'Nothing' })).resolves.toMatchObject({
            isError: true,
        });
    });
});

/** Says what the feed of `id` says of it. */
async function fed(id: string, authors: string[] | null, categories: string[] | null = null): Promise<void> {
    await orm(env.DB)
        .update(schema.item)
        .set({ authors, categories, durationSeconds: 1790 })
        .where(eq(schema.item.id, id));
}

describe('tallying by what feeds say', () => {
    const TOOL = 'tally_stories';

    it('counts by author, a story under each of its own, whatever the case of a name', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await item('aaaaaaaaa2', 1, 70);
        await item('aaaaaaaaa3', 1, 70);
        await item('aaaaaaaaa4', 2, 70);
        await fed('aaaaaaaaa1', ['Mary Shelley', 'Jane Austen']);
        await fed('aaaaaaaaa2', ['mary shelley']);
        await fed('aaaaaaaaa3', []);
        await closeAs('ada', 'aaaaaaaaa2', 1);

        const { text } = await useTool(ada, TOOL, { by: 'author' });

        expect(JSON.parse(text)).toMatchObject({
            rows: [
                { name: 'Mary Shelley', collected: 2, read: 1 },
                { name: 'Jane Austen', collected: 1, read: 0 },
            ],
            matchedNone: { collected: 1 },
            notKnown: { collected: 1 },
        });
    });

    it('counts by category within a source, and refuses to across them', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await item('aaaaaaaaa2', 2, 70);
        await fed('aaaaaaaaa1', null, ['News', 'Canals']);
        await fed('aaaaaaaaa2', null, ['News']);

        const within = await useTool(ada, TOOL, { by: 'category', source: 'Paper' });
        const across = await useTool(ada, TOOL, { by: 'category' });

        expect(JSON.parse(within.text)).toMatchObject({
            rows: [
                { name: 'Canals', collected: 1 },
                { name: 'News', collected: 1 },
            ],
        });
        expect(across).toMatchObject({ isError: true });
    });
});

describe('listing closed stories', () => {
    const TOOL = 'list_closed_stories';

    it('lists what was closed, the latest first, with what the scorer made of each', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Canal', reason: 'On a canal.' });
        await item('aaaaaaaaa2', 2, 30, { title: 'Column', category: 'Opinion' });
        await item('aaaaaaaaa3', 1, 90, { title: 'Open' });
        await matched('aaaaaaaaa1', ['Canals'], [], 'explainer');
        await closeAs('ada', 'aaaaaaaaa1', 1, 'skipped');
        await closeAs('ada', 'aaaaaaaaa2', 2, 'read', 'search');
        await open('ada', 'aaaaaaaaa2', 1, 'search');
        await open('grace', 'aaaaaaaaa1', 2);

        const { text } = await useTool(ada, TOOL);

        expect(JSON.parse(text)).toStrictEqual({
            stories: [
                {
                    title: 'Column',
                    source: 'Channel',
                    kind: 'watch',
                    link: 'https://channel.example/aaaaaaaaa2',
                    publishedOn: '2026-12-07',
                    closedAs: 'read',
                    closedOn: '2026-12-10',
                    closedFrom: 'search',
                    opened: true,
                    score: 30,
                    leftOutAs: 'Opinion',
                    subject: 'Topic of aaaaaaaaa2',
                    why: 'Reason for aaaaaaaaa2',
                },
                {
                    title: 'Canal',
                    source: 'Paper',
                    kind: 'read',
                    link: 'https://paper.example/aaaaaaaaa1',
                    publishedOn: '2026-12-07',
                    closedAs: 'skipped',
                    closedOn: '2026-12-10',
                    opened: false,
                    score: 70,
                    subject: 'Topic of aaaaaaaaa1',
                    form: 'explainer',
                    why: 'On a canal.',
                    likes: ['Canals'],
                    dislikes: [],
                },
            ],
            next: null,
        });
    });

    it('narrows by how it was closed, source, what it matched and the cut', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Liked canal' });
        await item('aaaaaaaaa2', 1, 70, { title: 'Nothing matched' });
        await item('aaaaaaaaa3', 2, 30, { title: 'Disliked' });
        await item('aaaaaaaaa4', 1, 70, { title: 'Not known' });
        await matched('aaaaaaaaa1', ['Canals']);
        await matched('aaaaaaaaa2', []);
        await matched('aaaaaaaaa3', [], ['Columns']);
        await closeAs('ada', 'aaaaaaaaa1', 1, 'skipped');
        await closeAs('ada', 'aaaaaaaaa2', 2, 'skipped');
        await closeAs('ada', 'aaaaaaaaa3', 3, 'read', 'left out');
        await closeAs('ada', 'aaaaaaaaa4', 4, 'skipped');
        const titles = async (input: Record<string, unknown>): Promise<unknown> => {
            const { text } = await useTool(ada, TOOL, input);
            const { stories } = JSON.parse(text) as { stories: { title: string }[] };
            return stories.map(({ title }) => title);
        };

        await expect(titles({ closedAs: 'read' })).resolves.toStrictEqual(['Disliked']);
        await expect(titles({ source: 'Channel' })).resolves.toStrictEqual(['Disliked']);
        await expect(titles({ like: 'canals' })).resolves.toStrictEqual(['Liked canal']);
        await expect(titles({ dislike: 'Columns' })).resolves.toStrictEqual(['Disliked']);
        await expect(titles({ matchedNothing: true })).resolves.toStrictEqual(['Nothing matched']);
        await expect(titles({ belowCut: true })).resolves.toStrictEqual(['Disliked']);
        await fed('aaaaaaaaa2', ['Mary Shelley'], ['Essays']);
        await expect(titles({ author: 'mary shelley' })).resolves.toStrictEqual(['Nothing matched']);
        await expect(titles({ closedFrom: 'left out' })).resolves.toStrictEqual(['Disliked']);
        await expect(titles({ closedFrom: 'tab' })).resolves.toStrictEqual([]);
        await expect(useTool(ada, TOOL, { closedFrom: 'closed' })).resolves.toMatchObject({ isError: true });
        await expect(titles({ since: '2026-12-11' })).resolves.toStrictEqual([]);
        await expect(titles({ until: '2026-12-10' })).resolves.toHaveLength(4);
    });

    it('lists a cluster closed as one once', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Lesser' });
        await item('aaaaaaaaa2', 2, 90, { title: 'Better' });
        await cluster('aaaaaaaaa1', 'aaaaaaaaa2');
        await closeAs('ada', 'aaaaaaaaa1', 1);
        await closeAs('ada', 'aaaaaaaaa2', 1);
        await fed('aaaaaaaaa2', ['Mary Shelley'], ['Essays']);

        const { text } = await useTool(ada, TOOL);

        expect(JSON.parse(text)).toMatchObject({
            stories: [{ title: 'Better', authors: ['Mary Shelley'], categories: ['Essays'], minutes: 30 }],
        });
        expect(JSON.parse(text)).toHaveProperty('stories.length', 1);
    });

    it('answers fifty, and the rest when asked from where it stopped', async () => {
        for (const number of Array.from({ length: 52 }, (_, index) => index + 10)) {
            await item(`aaaaaaaa${String(number)}`, 1, 60);
            await closeAs('ada', `aaaaaaaa${String(number)}`, number - 10);
        }

        const first = JSON.parse((await useTool(ada, TOOL)).text) as { stories: unknown[]; next: string };
        const rest = await useTool(ada, TOOL, { before: first.next });

        expect(first.stories).toHaveLength(50);
        expect(JSON.parse(rest.text)).toMatchObject({
            stories: [{ title: 'Title of aaaaaaaa11' }, { title: 'Title of aaaaaaaa10' }],
            next: null,
        });
    });

    it('lists for whoever signed in what they closed, and nobody else’s', async () => {
        await item('aaaaaaaaa1', 1, 70, { users: ['ada', 'grace'] });
        await item('aaaaaaaaa2', 1, 70, { users: ['ada', 'grace'] });
        await closeAs('ada', 'aaaaaaaaa1', 1, 'skipped');
        await closeAs('grace', 'aaaaaaaaa2', 2);

        const adas = await useTool(ada, TOOL);
        const graces = await useTool(grace, TOOL);

        expect(JSON.parse(adas.text)).toMatchObject({ stories: [{ title: 'Title of aaaaaaaaa1' }] });
        expect(JSON.parse(adas.text)).toHaveProperty('stories.length', 1);
        expect(JSON.parse(graces.text)).toMatchObject({ stories: [{ title: 'Title of aaaaaaaaa2' }] });
        expect(JSON.parse(graces.text)).toHaveProperty('stories.length', 1);
    });

    it('refuses a place to go on from that it did not give', async () => {
        await expect(useTool(ada, TOOL, { before: 'yesterday' })).resolves.toStrictEqual({
            text: 'Give before as the next of an earlier answer, unchanged',
            isError: true,
        });
    });
});

describe('listing opened stories', () => {
    const TOOL = 'list_opened_stories';

    it('lists what was opened, the latest first, with where from and how it was closed', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'From a tab' });
        await item('aaaaaaaaa2', 1, 30, { title: 'From left out', category: 'Opinion' });
        await item('aaaaaaaaa3', 1, 90, { title: 'Never opened' });
        await open('ada', 'aaaaaaaaa1', 2);
        await open('ada', 'aaaaaaaaa2', 3, 'left out');
        await closeAs('ada', 'aaaaaaaaa1', 1, 'skipped');

        const { text } = await useTool(ada, TOOL);

        expect(JSON.parse(text)).toMatchObject({
            stories: [
                { title: 'From left out', kind: 'read', openedOn: '2026-12-11', openedFrom: 'left out', score: 30 },
                { title: 'From a tab', openedFrom: 'tab', closedAs: 'skipped' },
            ],
            next: null,
        });
        expect(JSON.parse(text)).toHaveProperty('stories.length', 2);
        expect(JSON.parse(text)).not.toHaveProperty('stories.0.closedAs');
    });

    it('narrows to what was never closed, by source and by where it was opened from', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Closed' });
        await item('aaaaaaaaa2', 2, 70, { title: 'Left open' });
        await item('aaaaaaaaa3', 1, 70, { title: 'Repeats the closed' });
        await cluster('aaaaaaaaa1', 'aaaaaaaaa3');
        await open('ada', 'aaaaaaaaa1', 1);
        await open('ada', 'aaaaaaaaa2', 2, 'search');
        await open('ada', 'aaaaaaaaa3', 3);
        await closeAs('ada', 'aaaaaaaaa1', 1);
        const titles = async (input: Record<string, unknown>): Promise<unknown> => {
            const { text } = await useTool(ada, TOOL, input);
            const { stories } = JSON.parse(text) as { stories: { title: string }[] };
            return stories.map(({ title }) => title);
        };

        await expect(titles({ neverClosed: true })).resolves.toStrictEqual(['Left open']);
        await expect(titles({ source: 'Paper' })).resolves.toStrictEqual(['Repeats the closed', 'Closed']);
        await expect(titles({ openedFrom: 'search' })).resolves.toStrictEqual(['Left open']);
        await expect(titles({ since: '2026-12-12' })).resolves.toStrictEqual([]);
    });

    it('lists for whoever signed in what they opened, and nobody else’s', async () => {
        await item('aaaaaaaaa1', 1, 70, { users: ['ada', 'grace'] });
        await item('aaaaaaaaa2', 1, 70, { users: ['ada', 'grace'] });
        await open('ada', 'aaaaaaaaa1', 1);
        await open('grace', 'aaaaaaaaa2', 2);

        const adas = await useTool(ada, TOOL);
        const graces = await useTool(grace, TOOL);

        expect(JSON.parse(adas.text)).toMatchObject({ stories: [{ title: 'Title of aaaaaaaaa1' }] });
        expect(JSON.parse(adas.text)).toHaveProperty('stories.length', 1);
        expect(JSON.parse(graces.text)).toMatchObject({ stories: [{ title: 'Title of aaaaaaaaa2' }] });
        expect(JSON.parse(graces.text)).toHaveProperty('stories.length', 1);
    });
});
