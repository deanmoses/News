import { type Moment, momentOf, type ReadingView } from '@news/shared';
import type Anthropic from '@anthropic-ai/sdk';
import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { PARSER_VERSION } from '../../src/pipeline/feed';
import { runPipeline } from '../../src/pipeline/run';
import { ORIGIN, addFollows, addUser, callAsUser } from '../helpers';
import { connect, publishApp, useTool } from '../mcp';
import { item, readingView, sources, write } from '../reading-view';

// What someone a user follows has read, coming into that user's own reading view. ada follows grace, whose source she
// does not follow; hedy is followed by nobody unless a test says so.

const OWN = 'aaaaaaaaa1';
const THEIRS = 'aaaaaaaaa2';
const DISLIKED = 'aaaaaaaaa3';
const PRIVATE = 'aaaaaaaaa4';
const DISLIKE = 'Sports';

/** What the model gives each item, by its headline: a score, or the name of a dislike it matches. */
const JUDGED: Record<string, number | string> = {
    [`Title of ${THEIRS}`]: 12,
    [`Title of ${DISLIKED}`]: DISLIKE,
    [`Title of ${PRIVATE}`]: 90,
};

const create = vi.fn<(body: Anthropic.MessageCreateParamsNonStreaming) => Promise<unknown>>(async (body) => {
    const said = body.messages[0]?.content;
    const content = typeof said === 'string' ? said : '';
    const title = /^headline: (?<title>.+)$/mv.exec(content)?.groups?.['title'] ?? '';
    const judged = JUDGED[title] ?? 0;
    const answer = content.startsWith('Here are')
        ? { groups: [] }
        : {
              form: 'article',
              exclusions: typeof judged === 'string' ? [judged] : [],
              interests: [],
              topic: 'Science',
              reason: 'A reason.',
              score: typeof judged === 'string' ? 30 : judged,
          };
    return {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(answer) }],
        usage: { input_tokens: 100, output_tokens: 20 },
    };
});

/** How many items the model was asked to score. */
function scorings(): number {
    return create.mock.calls.filter(([body]) => JSON.stringify(body.messages).includes('Score this item')).length;
}

async function check(username = 'ada'): Promise<void> {
    await runPipeline(env, username, { client: { messages: { create } } as unknown as Pick<Anthropic, 'messages'> });
}

async function follow(username: string, name: string, method: 'PUT' | 'DELETE' = 'PUT'): Promise<void> {
    const path = `/api/people/${name}/following`;
    expect((await callAsUser(path, { method, headers: { origin: ORIGIN } }, username)).status).toBe(200);
}

/** Has every feed have just answered, so that none is to be asked, and following someone starts no run for that. */
async function feedsAnswered(): Promise<void> {
    await orm(env.DB).update(schema.source).set({ feedCollectedAt: schema.NOW, feedParser: PARSER_VERSION });
}

/** Puts what `username` read back to `days` days ago. */
async function readDaysAgo(username: string, id: string, days: number): Promise<void> {
    const at = momentOf(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
    const { itemState } = schema;
    await orm(env.DB)
        .insert(itemState)
        .values({ username, itemId: id, state: 'read', createdAt: at, updatedAt: at })
        .onConflictDoUpdate({ target: [itemState.username, itemState.itemId], set: { createdAt: at, updatedAt: at } });
}

const shown = ({ items }: ReadingView): string[] => items.map(({ id }) => id);
const left = ({ leftOut }: ReadingView): Record<string, string[]> =>
    Object.fromEntries(leftOut.map(({ reason, items }) => [reason, items.map(({ id }) => id)]));

beforeEach(async () => {
    create.mockClear();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 404 }));
    await sources([]);
    await addUser('hedy');
    await addFollows('ada', { sourceId: 1 });
    await addFollows('grace', { sourceId: 2 });
    await addFollows('hedy', { sourceId: 2 });
    await orm(env.DB)
        .insert(schema.userDislike)
        .values({ username: 'ada', name: DISLIKE, description: 'Match reports.', position: 1 });
    await item(OWN, 1, 80);
    await item(THEIRS, 2, 90, { users: ['grace'] });
    await item(DISLIKED, 2, 90, { users: ['grace'] });
    await item(PRIVATE, 2, 90, { users: ['hedy', 'grace'] });
});

describe('what a followed user reads', () => {
    beforeEach(async () => {
        await follow('ada', 'grace');
    });

    it('comes in with the next check, labeled, however low it ranks, unless it matches a dislike', async () => {
        await write('PUT', { ids: [THEIRS, DISLIKED], state: 'read' }, 'grace');

        expect(shown(await readingView('ada'))).toStrictEqual([OWN]);

        await check();
        const view = await readingView('ada');

        expect(shown(view)).toStrictEqual([OWN, THEIRS]);
        expect(view.items[1]?.readBy).toStrictEqual(['grace']);
        expect(left(view)).toStrictEqual({ [DISLIKE]: [DISLIKED] });
        expect(view.leftOut[0]?.items[0]?.readBy).toStrictEqual(['grace']);
    });

    it('is scored once, and nothing else of their sources is', async () => {
        await write('PUT', { ids: [THEIRS], state: 'read' }, 'grace');
        await check();
        await check();

        const { score } = schema;
        const scored = await orm(env.DB).select({ id: score.itemId }).from(score).where(eq(score.username, 'ada'));
        expect(scored.map(({ id }) => id).toSorted()).toStrictEqual([OWN, THEIRS]);
        expect(scorings()).toBe(1);
    });

    it('leaves once they restore it, will not read it after all or are no longer followed', async () => {
        await write('PUT', { ids: [THEIRS, DISLIKED], state: 'read' }, 'grace');
        await check();
        await write('DELETE', { ids: [THEIRS] }, 'grace');
        await write('PUT', { ids: [DISLIKED], state: 'skipped' }, 'grace');

        const without = await readingView('ada');
        expect(shown(without)).toStrictEqual([OWN]);
        expect(left(without)).toStrictEqual({});

        await write('PUT', { ids: [THEIRS], state: 'read' }, 'grace');
        expect(shown(await readingView('ada'))).toStrictEqual([OWN, THEIRS]);

        await follow('ada', 'grace', 'DELETE');
        expect(shown(await readingView('ada'))).toStrictEqual([OWN]);
    });

    it('stays among what the user closed', async () => {
        await write('PUT', { ids: [THEIRS], state: 'read' }, 'grace');
        await check();
        await write('PUT', { ids: [THEIRS], state: 'read' }, 'ada');
        await follow('ada', 'grace', 'DELETE');

        const response = await callAsUser('/api/closed?state=read', {}, 'ada');
        await expect(response.json()).resolves.toMatchObject({ items: [{ id: THEIRS, readBy: [] }] });
    });

    it('becomes the user’s own once they follow its source', async () => {
        await write('PUT', { ids: [THEIRS], state: 'read' }, 'grace');
        await check();
        await addFollows('ada', { sourceId: 2 });
        await check();
        await follow('ada', 'grace', 'DELETE');

        expect(left(await readingView('ada'))).toMatchObject({ 'Lower ranked': [THEIRS] });
    });

    it('stands on its own score when it is no longer among the latest', async () => {
        await readDaysAgo('grace', THEIRS, 30);
        await check();

        expect(shown(await readingView('ada'))).toStrictEqual([OWN, THEIRS]);

        // Ten more recent reads, more than a week ago too.
        for (let index = 0; index < 10; index += 1) {
            const id = `bbbbbbbbb${String(index)}`;
            await item(id, 2, 90, { users: ['grace'] });
            await readDaysAgo('grace', id, 8 + index);
        }

        const view = await readingView('ada');
        expect(shown(view)).toStrictEqual([OWN]);
        expect(left(view)).toStrictEqual({ 'Lower ranked': [THEIRS] });
    });

    it('is brought in though it was collected too long ago to make the cut', async () => {
        const old = 'ccccccccc1';
        await item(old, 2, 90, { users: ['grace'], seenAt: '2025-01-01T00:00:00.000Z' as Moment });
        await write('PUT', { ids: [old], state: 'read' }, 'grace');
        await check();

        expect(shown(await readingView('ada'))).toStrictEqual([OWN, old]);
    });

    it('is found by a search, and said to have made the cut', async () => {
        publishApp();
        const { access_token: token } = await connect('ada');
        await write('PUT', { ids: [THEIRS], state: 'read' }, 'grace');
        await check();

        const found = await callAsUser(`/api/search?q=${THEIRS}`, {}, 'ada');
        await expect(found.json()).resolves.toMatchObject({ items: [{ id: THEIRS }], leftOut: [] });
        const { text } = await useTool(token, 'find_stories', { words: THEIRS });
        expect(JSON.parse(text)).toMatchObject({ items: [{ place: 'made the cut', score: 12, readBy: ['grace'] }] });
    });
});

describe('what nobody else is told', () => {
    it('is what a followed user would not read: nothing is scored, and the answer is as if they had done nothing', async () => {
        // A run going on beside this one would change whether news is said to be coming, whenever it ended.
        await feedsAnswered();
        await follow('ada', 'grace');
        await check();
        const before = await readingView('ada');

        await write('PUT', { ids: [THEIRS, PRIVATE], state: 'skipped' }, 'grace');
        await check();

        expect(scorings()).toBe(0);
        await expect(readingView('ada')).resolves.toStrictEqual(before);
    });

    it('is what is read by someone the user does not follow, or who follows them', async () => {
        await follow('ada', 'grace');
        await write('PUT', { ids: [OWN], state: 'read' }, 'ada');
        await write('PUT', { ids: [PRIVATE], state: 'read' }, 'hedy');
        await check();
        await check('grace');

        expect(shown(await readingView('ada'))).toStrictEqual([]);
        expect(shown(await readingView('grace'))).not.toContain(OWN);
        const { score } = schema;
        const ofAdas = await orm(env.DB)
            .select()
            .from(score)
            .where(and(eq(score.itemId, OWN), eq(score.username, 'grace')));
        expect(ofAdas).toStrictEqual([]);
    });
});

describe('following someone', () => {
    async function runs(username: string): Promise<number> {
        return orm(env.DB).$count(schema.run, eq(schema.run.username, username));
    }

    it('starts a check when they have read what has yet to be scored, and not otherwise', async () => {
        await feedsAnswered();
        await follow('ada', 'grace');
        await expect(runs('ada')).resolves.toBe(0);

        await follow('ada', 'grace', 'DELETE');
        await write('PUT', { ids: [THEIRS], state: 'read' }, 'grace');
        await follow('ada', 'grace');
        await expect(runs('ada')).resolves.toBe(1);

        // One is going already, which does not stop them from following.
        await follow('ada', 'hedy');
        await expect(runs('ada')).resolves.toBe(1);
        await expect(runs('grace')).resolves.toBe(0);
    });
});
