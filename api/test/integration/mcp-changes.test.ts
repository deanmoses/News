import { env } from 'cloudflare:workers';
import { API, type Moment, SETTINGS, SETTINGS_CHANGES, type Settings } from '@news/shared';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { MODEL, judgment, message } from '../model';
import { addUsers, connect, publishApp, useTool } from '../mcp';
import { close, item, sources } from '../reading-view';
import { callAsUser } from '../helpers';
import { watch } from '../workflows';

const WHY = { why: 'They said so.' };
const POTTERY = { name: 'Pottery', description: 'How it is made.', endsOn: '2001-06-15' };

async function ask(token: string, name: string, input: Record<string, unknown> = {}): Promise<unknown> {
    const { text } = await useTool(token, name, input);
    return valibot.parse(valibot.pipe(valibot.string(), valibot.parseJson()), text);
}

async function settings(username = 'ada'): Promise<Settings> {
    const response = await callAsUser(API.settings, {}, username);
    return valibot.parse(SETTINGS, await response.json());
}

let ada = '';
let grace = '';

beforeEach(async () => {
    await sources();
    await addUsers('grace');
    publishApp();
    ({ access_token: ada } = await connect('ada'));
    ({ access_token: grace } = await connect('grace'));
    for (const name of ['Canals', 'Bridges', 'Tunnels']) {
        await ask(ada, 'save_like', { name, description: 'How they work.', ...WHY });
    }
});

describe('saving a like', () => {
    it('adds it last, with what it does not say left empty, for whoever signed in alone', async () => {
        const answer = await ask(ada, 'save_like', { ...POTTERY, ...WHY });

        expect(answer).toMatchObject({ was: null, now: { ...POTTERY, note: null, kinds: null } });
        const { likes } = await settings();
        expect(likes.map(({ name }) => name)).toStrictEqual(['Canals', 'Bridges', 'Tunnels', 'Pottery']);
        await expect(settings('grace')).resolves.toMatchObject({ likes: [] });
    });

    it('changes one in its place, leaving be what is left out, and says what it was', async () => {
        const answer = await ask(ada, 'save_like', { id: 2, name: 'Bridges', description: 'Old ones.', ...WHY });

        expect(answer).toMatchObject({
            was: { id: 2, description: 'How they work.' },
            now: { id: 2, description: 'Old ones.', endsOn: null },
        });
        const { likes } = await settings();
        expect(likes.map(({ name }) => name)).toStrictEqual(['Canals', 'Bridges', 'Tunnels']);
    });

    it.for([
        { name: 'a new one', input: { ...POTTERY, above: 2 }, want: ['Canals', 'Pottery', 'Bridges', 'Tunnels'] },
        {
            name: 'one that is there',
            input: { id: 3, name: 'Tunnels', description: 'x', above: 1 },
            want: ['Tunnels', 'Canals', 'Bridges'],
        },
    ])('puts $name above the one named', async ({ input, want }) => {
        await ask(ada, 'save_like', { ...input, ...WHY });

        const { likes } = await settings();
        expect(likes.map(({ name }) => name)).toStrictEqual(want);
    });

    it('keeps the reason, and the app it came through', async () => {
        const response = await callAsUser(API.settingsChanges);
        const { changes } = valibot.parse(SETTINGS_CHANGES, await response.json());

        expect(changes[0]).toMatchObject({ operation: 'like.add', via: 'token', ...WHY });
    });

    it.for([
        { name: 'a name another has', input: { name: 'Canals', description: 'x' } },
        { name: 'an id that is not there', input: { id: 99, name: 'Canals', description: 'x' } },
        { name: 'a place that is not there', input: { ...POTTERY, above: 99 } },
        { name: 'a place above itself', input: { id: 1, name: 'Canals', description: 'x', above: 1 } },
    ])('refuses $name, and changes nothing', async ({ input }) => {
        const before = await settings();

        await expect(useTool(ada, 'save_like', { ...input, ...WHY })).resolves.toMatchObject({ isError: true });
        await expect(settings()).resolves.toStrictEqual(before);
    });

    it("cannot reach another user's", async () => {
        const input = { id: 1, name: 'Mine', description: 'x', ...WHY };

        await expect(useTool(grace, 'save_like', input)).resolves.toMatchObject({ isError: true });
        await expect(settings()).resolves.toMatchObject({ likes: [{ name: 'Canals' }, {}, {}] });
    });
});

describe('the other changes', () => {
    it('saves a dislike, and takes it away again', async () => {
        const dislike = { name: 'Sport', description: 'All of it.', kinds: ['read'] };
        await expect(ask(ada, 'save_dislike', { ...dislike, ...WHY })).resolves.toMatchObject({ now: dislike });

        const removal = { list: 'dislikes', id: 1, ...WHY };
        await expect(useTool(grace, 'remove_like_or_dislike', removal)).resolves.toMatchObject({ isError: true });
        await expect(ask(ada, 'remove_like_or_dislike', removal)).resolves.toMatchObject({ removed: dislike });
        await expect(settings()).resolves.toMatchObject({ dislikes: [], likes: [{}, {}, {}] });
    });

    it('takes away a like', async () => {
        await ask(ada, 'remove_like_or_dislike', { list: 'likes', id: 2, ...WHY });

        await expect(settings()).resolves.toMatchObject({ likes: [{ name: 'Canals' }, { name: 'Tunnels' }] });
    });

    it('replaces the text about the person', async () => {
        await ask(ada, 'save_about', { about: 'Reads slowly.', ...WHY });

        await expect(settings()).resolves.toMatchObject({ about: 'Reads slowly.' });
        await expect(settings('grace')).resolves.toMatchObject({ about: null });
    });
});

describe('scoring again what a change bears on', () => {
    beforeEach(async () => {
        await item('aaaaaaaaa1', 1, 40, { title: 'A kiln in a barn' });
        await item('aaaaaaaaa2', 1, 80, { title: 'Old stone' });
        await item('aaaaaaaaa3', 1, 70, { title: 'A kiln, closed' });
        await item('aaaaaaaaa4', 1, 90, { title: 'A kiln, long ago', seenAt: '2020-01-01T00:00:00.000Z' as Moment });
        await item('aaaaaaaaa5', 1, 60, { title: 'Something else' });
        await close('aaaaaaaaa3', 1);
        const { score } = schema;
        await orm(env.DB)
            .update(score)
            .set({ likes: ['Bridges'], dislikes: [] })
            .where(eq(score.itemId, 'aaaaaaaaa2'));
    });

    it('finds what matched the old wording or holds the new, and could still be shown', async () => {
        const found = await ask(ada, 'find_affected_stories', {
            matched: ['Bridges'],
            searches: ['kiln', 'glaze'],
        });

        expect(found).toStrictEqual({
            count: 2,
            costInCents: 1,
            items: [
                { id: 'aaaaaaaaa2', title: 'Old stone', source: 'Paper', score: 80 },
                { id: 'aaaaaaaaa1', title: 'A kiln in a barn', source: 'Paper', score: 40 },
            ],
        });
    });

    it('finds nothing when asked about nothing, and only what holds every word of a search', async () => {
        await expect(ask(ada, 'find_affected_stories')).resolves.toMatchObject({ count: 0, items: [], costInCents: 0 });
        await expect(
            ask(ada, 'find_affected_stories', { searches: ['barn kiln', 'barn stone'] }),
        ).resolves.toMatchObject({ items: [{ id: 'aaaaaaaaa1' }] });
    });

    it('takes as much to look for as it says it does', async () => {
        const matched = Array.from({ length: 10 }, (_, index) => `Like ${String(index)}`);
        const searches = Array.from({ length: 12 }, (_, index) => `one two three four five ${String(index)}`);

        await expect(ask(ada, 'find_affected_stories', { matched, searches })).resolves.toMatchObject({ count: 0 });
    });

    it.for([
        { name: 'less than it costs', input: { ids: ['aaaaaaaaa1'], agreedCents: 0 }, says: 'It would cost 1 cents' },
        { name: 'an item that is not one', input: { ids: ['aaaaaaaaa1', 'no'], agreedCents: 1 }, says: 'Not every id' },
    ])('starts nothing for $name', async ({ input, says }) => {
        const { text, isError } = await useTool(ada, 'rescore_stories', input);

        expect(isError).toBe(true);
        expect(text).toContain(says);
        await expect(orm(env.DB).select().from(schema.run).all()).resolves.toStrictEqual([]);
    });

    it('neither finds nor scores what is only another user’s', async () => {
        await orm(env.DB).update(schema.follow).set({ active: false }).where(eq(schema.follow.sourceId, 2));
        await item('aaaaaaaaa6', 2, 40, { title: 'A kiln elsewhere', users: ['grace'] });

        await expect(ask(ada, 'find_affected_stories', { searches: ['elsewhere'] })).resolves.toMatchObject({
            count: 0,
        });
        await expect(ask(grace, 'find_affected_stories', { searches: ['kiln'] })).resolves.toMatchObject({
            items: [{ id: 'aaaaaaaaa6' }],
        });
        await expect(useTool(ada, 'rescore_stories', { ids: ['aaaaaaaaa6'], agreedCents: 1 })).resolves.toMatchObject({
            isError: true,
        });
        await expect(orm(env.DB).select().from(schema.run).all()).resolves.toStrictEqual([]);
    });

    it('starts a run that scores those again, and refuses another while it goes', async () => {
        publishApp('Test app', { [MODEL]: () => Response.json(message(judgment({ score: 77 }))) });
        await using runs = await watch(env.PIPELINE);
        await runs.modifyAll(async (run) => {
            await run.disableSleeps();
            await run.mockStepResult(
                { name: 'fetch and store' },
                { feeds: 0, freshFeeds: 0, unchangedFeeds: 0, failedFeeds: [], itemsStored: 0, brought: [] },
            );
        });
        const input = { ids: ['aaaaaaaaa1', 'aaaaaaaaa2'], agreedCents: 1 };

        await expect(ask(ada, 'rescore_stories', input)).resolves.toStrictEqual({ items: 2, costInCents: 1 });
        await expect(useTool(ada, 'rescore_stories', input)).resolves.toMatchObject({ isError: true });

        const [run] = await runs.get();
        await expect(run?.waitForStepResult({ name: 'choose what to score' })).resolves.toMatchObject({
            username: 'ada',
            ids: ['aaaaaaaaa1', 'aaaaaaaaa2'],
        });
        await run?.waitForStatus('complete');
        const { itemId, username, score } = schema.score;
        const rescored = await orm(env.DB).select({ itemId, username }).from(schema.score).where(eq(score, 77)).all();
        expect(rescored.toSorted((one, other) => one.itemId.localeCompare(other.itemId))).toStrictEqual([
            { itemId: 'aaaaaaaaa1', username: 'ada' },
            { itemId: 'aaaaaaaaa2', username: 'ada' },
        ]);
    });
});
