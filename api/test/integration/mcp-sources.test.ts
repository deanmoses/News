import type { Day } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { feedsOf } from '../../src/settings/feeds';
import { addFollows } from '../helpers';
import { addSource, addUsers, connect, publishApp, send, sources, useTool } from '../mcp';
import { feedAnswer } from '../rss';

beforeEach(async () => {
    await addUsers('ada', 'grace');
    publishApp();
});

describe('following a source', () => {
    const TOOL = 'set_source_following';

    it('stops a source by its name, and records who did it through what and why', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('ada');

        const { isError } = await useTool(tokens.access_token, TOOL, {
            source: 'a Journal',
            following: false,
            why: 'Too much of it',
        });

        expect(isError).toBe(false);
        await expect(sources()).resolves.toStrictEqual([
            { feedUrl: 'https://journal.example.com/1', active: false, inactiveReason: 'Too much of it' },
        ]);
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            {
                username: 'ada',
                via: 'token',
                tokenName: 'Test app',
                operation: 'source.turn_off',
                why: 'Too much of it',
            },
        ]);
    });

    it('follows and stops for whoever signed in, and nobody else', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('grace');
        const input = { source: 'A journal', why: 'Said so' };

        const followed = await useTool(tokens.access_token, TOOL, { ...input, following: true });
        const afterFollowing = [await sources('ada'), await sources('grace')];
        await useTool(tokens.access_token, TOOL, { ...input, following: false });

        expect(followed.isError).toBe(false);
        expect(afterFollowing).toMatchObject([[{ active: true }], [{ active: true }]]);
        await expect(sources('ada')).resolves.toMatchObject([{ active: true }]);
        await expect(sources('grace')).resolves.toMatchObject([{ active: false, inactiveReason: 'Said so' }]);
    });

    it('leaves a source that is already stopped as it is, with its reason', async () => {
        await addSource('A journal', 'https://journal.example.com/1', 'Moved');
        const tokens = await connect('ada');

        const { isError } = await useTool(tokens.access_token, TOOL, {
            source: 'A journal',
            following: false,
            why: 'Dull',
        });

        expect(isError).toBe(false);
        await expect(sources()).resolves.toMatchObject([{ active: false, inactiveReason: 'Moved' }]);
    });

    it('turns down, with the reason, a source the user never followed', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('grace');

        await useTool(tokens.access_token, TOOL, { source: 'A journal', following: false, why: 'Too long' });

        await expect(sources('grace')).resolves.toMatchObject([{ active: false, inactiveReason: 'Too long' }]);
        await expect(sources('ada')).resolves.toMatchObject([{ active: true, inactiveReason: null }]);
    });

    it.each([
        { following: false, feed: 'https://journal.example.com/1', after: [false, true, false] },
        { following: true, feed: 'https://journal.example.com/3', after: [true, true, true] },
    ])('changes nothing when several sources go by the name until told which ($following)', async (wanted) => {
        await addSource('A journal', 'https://journal.example.com/1');
        await addSource('A journal', 'https://journal.example.com/2');
        await addSource('A journal', 'https://journal.example.com/3', 'Moved');
        const tokens = await connect('ada');
        const input = { source: 'A journal', following: wanted.following, why: 'Said so' };

        const vague = await useTool(tokens.access_token, TOOL, input);
        const untouched = await sources();
        const exact = await useTool(tokens.access_token, TOOL, { ...input, feedUrl: wanted.feed });
        const after = await sources();

        expect(vague).toStrictEqual({
            text: 'Several sources go by that name. Say which one: A journal, https://journal.example.com/1 (followed); A journal, https://journal.example.com/2 (followed); A journal, https://journal.example.com/3 (stopped: Moved)',
            isError: true,
        });
        expect(untouched.map(({ active }) => active)).toStrictEqual([true, true, false]);
        expect(exact.isError).toBe(false);
        expect(after.map(({ active }) => active)).toStrictEqual(wanted.after);
    });

    it('stops one section of a publication by its title, and asks which when given the publication alone', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        await addSource('A journal', 'https://journal.example.com/2');
        await orm(env.DB).update(schema.source).set({ section: 'Boats' }).where(eq(schema.source.id, 1));
        await orm(env.DB).update(schema.source).set({ section: 'Tea' }).where(eq(schema.source.id, 2));
        const tokens = await connect('ada');
        const input = { following: false, why: 'Said so' };

        const vague = await useTool(tokens.access_token, TOOL, { ...input, source: 'A journal' });
        const exact = await useTool(tokens.access_token, TOOL, { ...input, source: 'a journal: boats' });

        expect(vague.isError).toBe(true);
        expect(vague.text).toContain('A journal: Boats, https://journal.example.com/1 (followed)');
        expect(JSON.parse(exact.text)).toMatchObject({ source: 'A journal: Boats', following: false });
        await expect(sources()).resolves.toMatchObject([{ active: false }, { active: true }]);
    });

    it('offers the names that hold one it does not know', async () => {
        await addSource('The London Journal', 'https://journal.example.com/1');
        const tokens = await connect('ada');

        const answer = await useTool(tokens.access_token, TOOL, { source: 'journal', following: false, why: 'Dull' });

        expect(answer).toStrictEqual({
            text: 'No source is called that. Did you mean: The London Journal?',
            isError: true,
        });
    });
});

describe('setting a priority on a source', () => {
    const TOOL = 'set_source_priority';

    /** The priority on each feed, as `username` has them. */
    async function priorities(username = 'ada'): Promise<string[]> {
        const feeds = await feedsOf(orm(env.DB), username);
        return feeds.map(({ priority }) => priority);
    }

    it.each([
        { priority: 'favorite', stored: 'favorite' },
        { priority: 'always shown', stored: 'always shown' },
    ])('makes a source $priority by its name, for whoever signed in alone', async ({ priority, stored }) => {
        await addSource('A journal', 'https://journal.example.com/1');
        await addFollows('grace', { sourceId: 1 });
        const ada = await connect('ada');
        const grace = await connect('grace');

        const { isError } = await useTool(ada.access_token, TOOL, { source: 'a Journal', priority, why: 'Never dull' });
        const adas = await useTool(ada.access_token, 'list_sources');
        const graces = await useTool(grace.access_token, 'list_sources');

        expect(isError).toBe(false);
        await expect(priorities('ada')).resolves.toStrictEqual([stored]);
        await expect(priorities('grace')).resolves.toStrictEqual(['normal']);
        expect(JSON.parse(adas.text)).toMatchObject({ following: [{ priority }] });
        expect(graces.text).not.toContain('priority');
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { username: 'ada', tokenName: 'Test app', operation: 'source.set_priority', why: 'Never dull' },
        ]);
    });

    it('is for one section of a publication, and asks which when given the publication alone', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        await addSource('A journal', 'https://journal.example.com/2');
        await orm(env.DB).update(schema.source).set({ section: 'Boats' }).where(eq(schema.source.id, 1));
        await orm(env.DB).update(schema.source).set({ section: 'Tea' }).where(eq(schema.source.id, 2));
        const tokens = await connect('ada');
        const input = { priority: 'favorite', why: 'Said so' };

        const vague = await useTool(tokens.access_token, TOOL, { ...input, source: 'A journal' });
        const untouched = await priorities();
        await useTool(tokens.access_token, TOOL, { ...input, source: 'A journal: Tea' });

        expect(vague.isError).toBe(true);
        expect(untouched).toStrictEqual(['normal', 'normal']);
        await expect(priorities()).resolves.toStrictEqual(['normal', 'favorite']);

        // Of the two, they now follow one.
        await useTool(tokens.access_token, 'set_source_following', {
            source: 'A journal: Boats',
            following: false,
            why: 'Said so',
        });
        await useTool(tokens.access_token, TOOL, { ...input, source: 'A journal', priority: 'always shown' });

        await expect(priorities()).resolves.toStrictEqual(['normal', 'always shown']);
    });

    it('refuses a source the user does not follow', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('grace');

        const answer = await useTool(tokens.access_token, TOOL, {
            source: 'A journal',
            priority: 'favorite',
            why: 'Said so',
        });

        expect(answer).toStrictEqual({
            text: 'The user does not follow that source, and a priority is for one they follow',
            isError: true,
        });
        await expect(priorities('grace')).resolves.toStrictEqual(['normal']);
    });

    it('offers the names that hold one it does not know', async () => {
        await addSource('The London Journal', 'https://journal.example.com/1');
        const tokens = await connect('ada');

        const answer = await useTool(tokens.access_token, TOOL, {
            source: 'journal',
            priority: 'always shown',
            why: 'Said so',
        });

        expect(answer).toStrictEqual({
            text: 'No source is called that. Did you mean: The London Journal?',
            isError: true,
        });
        await expect(priorities()).resolves.toStrictEqual(['normal']);
    });
});

describe('listing the sources', () => {
    const JOURNAL = { source: 'A journal', feedUrl: 'https://journal.example.com/1', kind: 'read', cadence: 'weekly' };
    const DIGEST = { source: 'A digest', feedUrl: 'https://digest.example.com/1', kind: 'read', cadence: 'weekly' };

    it('says where whoever signed in stands on each, and that another follows it, but not that they stopped it', async () => {
        await addSource(JOURNAL.source, JOURNAL.feedUrl);
        await addSource(DIGEST.source, DIGEST.feedUrl, 'Dull');
        const [ada, grace] = [await connect('ada', 'read'), await connect('grace', 'read')];

        const adas = await useTool(ada.access_token, 'list_sources');
        const graces = await useTool(grace.access_token, 'list_sources');

        expect(JSON.parse(adas.text)).toStrictEqual({
            following: [JOURNAL],
            stopped: [{ ...DIGEST, because: 'Dull' }],
            notFollowed: [],
        });
        expect(JSON.parse(graces.text)).toStrictEqual({
            following: [],
            stopped: [],
            notFollowed: [{ ...JOURNAL, followedBy: ['ada'] }],
        });
    });

    it('says which are favorites or always shown', async () => {
        await addSource(JOURNAL.source, JOURNAL.feedUrl);
        await addSource(DIGEST.source, DIGEST.feedUrl);
        const { follow } = schema;
        const database = orm(env.DB);
        await database.update(follow).set({ priority: 'favorite' }).where(eq(follow.sourceId, 1));
        await database.update(follow).set({ priority: 'always shown' }).where(eq(follow.sourceId, 2));
        const tokens = await connect('ada', 'read');

        const { text } = await useTool(tokens.access_token, 'list_sources');

        expect(JSON.parse(text)).toMatchObject({
            following: [
                { ...JOURNAL, priority: 'favorite' },
                { ...DIGEST, priority: 'always shown' },
            ],
        });
    });

    it.each(['JOURNAL', 'journal.example.com'])('finds those with %s in the name or address', async (matching) => {
        await addSource(JOURNAL.source, JOURNAL.feedUrl);
        await addSource(DIGEST.source, DIGEST.feedUrl);
        const tokens = await connect('ada');

        const { text } = await useTool(tokens.access_token, 'list_sources', { matching });

        expect(JSON.parse(text)).toStrictEqual({ following: [JOURNAL], stopped: [], notFollowed: [] });
    });
});

describe('adding a source', () => {
    const FEED = 'https://journal.example.com/feed';
    const INPUT = {
        source: 'A journal',
        feedUrl: FEED,
        kind: 'read',
        cadence: 'monthly',
        description: 'Essays on anything slow',
        why: 'Slow',
    };

    it('has whoever signed in follow it, and nobody else, and records it', async () => {
        publishApp('Test app', { [FEED]: () => feedAnswer('A journal', []) });
        const tokens = await connect('grace');

        const { text, isError } = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(isError).toBe(false);
        expect({ ...JSON.parse(text), why: 'Slow' }).toStrictEqual({ ...INPUT, following: true, stoppedBecause: null });
        await expect(sources('grace')).resolves.toMatchObject([{ feedUrl: FEED, active: true }]);
        await expect(sources('ada')).resolves.toMatchObject([{ feedUrl: FEED, active: false, inactiveReason: null }]);
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { username: 'grace', tokenName: 'Test app', operation: 'source.add', why: 'Slow' },
        ]);
    });

    it('keeps one that was turned down, without asking its site', async () => {
        const tokens = await connect('ada');

        const { text, isError } = await useTool(tokens.access_token, 'turn_down_source', {
            source: 'A journal',
            feedUrl: FEED,
            kind: 'read',
            why: 'Slow',
        });

        expect(isError).toBe(false);
        expect(JSON.parse(text)).toMatchObject({ source: 'A journal', following: false, stoppedBecause: 'Slow' });
        await expect(sources()).resolves.toStrictEqual([{ feedUrl: FEED, active: false, inactiveReason: 'Slow' }]);
    });

    it('follows one another user added as it is, and says what it is', async () => {
        await addSource('The Journal', FEED);
        const tokens = await connect('grace');

        const { text } = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(JSON.parse(text)).toMatchObject({ source: 'The Journal', cadence: 'weekly', following: true });
    });

    it.each([
        { name: 'what is not a feed', site: () => new Response('<html></html>'), says: 'did not answer with a feed' },
        { name: 'a site that refuses', site: () => new Response('', { status: 403 }), says: '403' },
    ])('refuses $name, and says so', async ({ site, says }) => {
        publishApp('Test app', { [FEED]: site });
        const tokens = await connect('ada');

        const { text, isError } = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(isError).toBe(true);
        expect(text).toContain(says);
        await expect(sources()).resolves.toStrictEqual([]);
    });

    it.each([
        { name: 'add_source', described: { description: INPUT.description } },
        { name: 'turn_down_source', described: {} },
    ])('refuses a private feed through $name, and says why', async ({ name, described }) => {
        const tokens = await connect('ada');
        const { source, kind, cadence, why } = INPUT;

        const { text, isError } = await useTool(tokens.access_token, name, {
            source,
            kind,
            cadence,
            why,
            ...described,
            feedUrl: `${FEED}?token=hunter2`,
        });

        expect(isError).toBe(true);
        expect(text).toContain('looks private');
        expect(text).not.toContain('hunter2');
        await expect(sources()).resolves.toStrictEqual([]);
    });

    it('refuses one the user stopped, with the reason they gave', async () => {
        await addSource('A journal', FEED, 'Dull');
        const tokens = await connect('ada');

        const answer = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(answer).toStrictEqual({
            text: 'You already have that feed, as A journal (stopped: Dull)',
            isError: true,
        });
    });

    it('is not for an app that only reads', async () => {
        const tokens = await connect('ada', 'read');

        await send(tokens.access_token, 'tools/call', { name: 'add_source', arguments: INPUT });

        await expect(sources()).resolves.toStrictEqual([]);
    });
});

describe('changing the address of a source', () => {
    it('is for everyone who follows it, and is recorded for who asked', async () => {
        const moved = 'https://cast.example.com/journal';
        await addSource('A journal', 'https://journal.example.com/1');
        await addFollows('grace', { sourceId: 1 });
        await orm(env.DB)
            .insert(schema.item)
            .values({
                id: 'aaaaaaaaa1',
                sourceId: 1,
                title: 'A piece',
                link: 'https://journal.example.com/a',
                publishedOn: '2026-12-07' as Day,
            });
        await orm(env.DB).insert(schema.itemGuid).values({ sourceId: 1, guid: 'a', itemId: 'aaaaaaaaa1' });
        publishApp('Test app', {
            [moved]: () =>
                feedAnswer('A journal', [
                    {
                        title: 'A piece',
                        link: 'https://cast.example.com/a',
                        guid: 'a',
                        at: 'Mon, 07 Dec 2026 09:00:00 GMT',
                    },
                ]),
        });
        const tokens = await connect('grace');

        const { text, isError } = await useTool(tokens.access_token, 'change_source_address', {
            source: 'a journal',
            newFeedUrl: moved,
            why: 'Its site says so',
        });

        expect(isError).toBe(false);
        expect(JSON.parse(text)).toMatchObject({ source: 'A journal', feedUrl: moved });
        await expect(sources('ada')).resolves.toMatchObject([{ feedUrl: moved, active: true }]);
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { username: 'grace', operation: 'source.move', why: 'Its site says so' },
        ]);
    });
});
