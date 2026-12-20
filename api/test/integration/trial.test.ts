import { type Day, type Moment, momentOf, READING_VIEW, type ReadingView, TRIAL, type Trial } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { interrupted } from '../collide';
import { ORIGIN, call, callAsUser } from '../helpers';
import { MODEL, judgment, message } from '../model';
import { close, item, readingView, sources } from '../reading-view';
import { watch } from '../workflows';

async function send(method: string, path: string, body?: unknown, database = env.DB): Promise<Response> {
    const init = {
        method,
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    };
    return callAsUser(path, init, 'ada', { DB: database });
}

async function refused(method: string, path: string, body?: unknown, database = env.DB): Promise<number> {
    const response = await send(method, path, body, database);
    await response.body?.cancel();
    return response.status;
}

async function trial(): Promise<Trial> {
    const response = await callAsUser('/api/trial');
    return valibot.parse(TRIAL, await response.json());
}

async function trialReadingView(): Promise<ReadingView> {
    const response = await callAsUser('/api/trial/reading-view');
    return valibot.parse(READING_VIEW, await response.json());
}

/**
 * What the model was asked, each request's prompt and message, and the score it gives each item by id: 80 unless
 * `scores` says.
 */
function model(scores: Record<string, number> = {}): { prompts: string[]; messages: string[] } {
    const asked = { prompts: [] as string[], messages: [] as string[] };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        if (request.url !== MODEL) {
            return new Response('', { status: 404 });
        }
        const sent = valibot.parse(
            valibot.object({
                system: valibot.array(valibot.object({ text: valibot.string() })),
                messages: valibot.array(valibot.object({ content: valibot.string() })),
            }),
            await request.json(),
        );
        asked.prompts.push(sent.system[0]?.text ?? '');
        asked.messages.push(sent.messages[0]?.content ?? '');
        const id = /^id: (?<id>.+)$/mv.exec(sent.messages[0]?.content ?? '')?.groups?.['id'] ?? '';
        const score = scores[id] ?? 80;
        const exclusions = score >= 50 ? [] : [DULL.name];
        return Response.json(message(judgment({ exclusions, reason: `Tried ${id}.`, score })));
    });
    return asked;
}

/** Why each trial here is tried, unless it says. */
const NOTE = 'A try.';

/** Starts a trial of `body` and waits for its scoring to end. */
async function tried(body: object): Promise<void> {
    await using scorings = await watch(env.TRIAL);
    await scorings.modifyAll(async (modifier) => modifier.disableRetryDelays());
    const response = await send('POST', '/api/trial', { note: NOTE, ...body });
    await response.body?.cancel();
    expect(response.status).toBe(202);
    const [scoring] = await scorings.get();
    await scoring?.waitForStatus('complete');
}

const STAYS = '0000000001';
const LEAVES = '0000000002';
const JOINS = '0000000003';
const RISES = '0000000004';
const CLOSED = '0000000005';
const BACK = '0000000006';

const DULL = { name: 'Columns', description: 'One writer on the week.' };

beforeEach(async () => {
    const database = orm(env.DB);
    await database.insert(schema.user).values({ username: 'ada' });
    await sources();
    await database
        .insert(schema.userDislike)
        .values({ username: 'ada', id: 1, name: 'Sport', description: 'Any of it.', position: 0 });
});

describe('starting a trial', () => {
    it('needs the user', async () => {
        const response = await call('/api/trial', { method: 'POST', body: '{}' });

        expect(response.status).toBe(401);
    });

    it.each([
        { name: 'no note', body: { note: undefined }, status: 400 },
        { name: 'a blank note', body: { note: ' ' }, status: 400 },
        { name: 'a key it does not know', body: { dislike: [] }, status: 400 },
        { name: 'a row with a key it does not know', body: { dislikes: [{ ...DULL, rank: 1 }] }, status: 400 },
        { name: 'a row the list does not have', body: { dislikes: [{ id: 7, ...DULL }] }, status: 400 },
        {
            name: 'a row named twice',
            body: {
                dislikes: [
                    { id: 1, ...DULL },
                    { id: 1, name: 'Sport', description: 'x' },
                ],
            },
            status: 400,
        },
        { name: 'a way of scoring it does not know', body: { scoring: 'pairs' }, status: 400 },
        { name: 'two rows by one name', body: { dislikes: [DULL, DULL] }, status: 409 },
    ])('refuses $name', async ({ body, status }) => {
        await expect(refused('POST', '/api/trial', { note: NOTE, ...body })).resolves.toBe(status);
        await expect(orm(env.DB).select().from(schema.trial).all()).resolves.toStrictEqual([]);
    });

    it('answers a trial that is scoring, with what it proposes', async () => {
        await using scorings = await watch(env.TRIAL);
        await scorings.modifyAll(async (modifier) =>
            modifier.mockStepResult({ name: `score ada ${STAYS}` }, { title: 'A title', stopped: null, usage: {} }),
        );
        await item(STAYS, 1, 80);

        const response = await send('POST', '/api/trial', {
            note: 'Fewer columns.',
            dislikes: [DULL],
        });

        expect(response.status).toBe(202);
        expect(valibot.parse(TRIAL, await response.json())).toMatchObject({
            state: 'scoring',
            note: 'Fewer columns.',
            proposal: { dislikes: [DULL] },
            comparison: null,
        });
        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
    });

    it('keeps what a row that stays has of each field the proposal leaves out, and gives a new one the defaults', async () => {
        model();
        await item(STAYS, 1, 80);
        await using scorings = await watch(env.TRIAL);
        const database = orm(env.DB);
        const said = { name: 'Rivers' } as const;
        const held = {
            endsOn: '2027-06-15' as Day,
            note: 'Since the trip.',
            kinds: ['read'],
        } as const;
        await database.insert(schema.userLike).values({
            ...said,
            ...held,
            kinds: [...held.kinds],
            username: 'ada',
            id: 1,
            description: 'Any of them.',
            position: 0,
        });
        await database
            .update(schema.userDislike)
            .set({ kinds: ['watch'] })
            .where(eq(schema.userDislike.id, 1));

        const response = await send('POST', '/api/trial', {
            note: NOTE,
            likes: [
                { id: 1, ...said, description: 'Long ones.' },
                { name: 'Maps', description: 'Old ones.' },
            ],
            dislikes: [{ id: 1, name: 'Sport', description: 'All of it.' }],
        });

        const { proposal } = valibot.parse(TRIAL, await response.json());
        expect(proposal.likes).toStrictEqual([
            { id: 1, ...said, ...held, description: 'Long ones.' },
            {
                name: 'Maps',
                description: 'Old ones.',
                endsOn: null,
                note: null,
                kinds: null,
            },
        ]);
        expect(proposal.dislikes).toStrictEqual([
            { id: 1, name: 'Sport', description: 'All of it.', kinds: ['watch'] },
        ]);
        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
    });

    it('clears a field of a row that stays when the proposal gives null for it', async () => {
        model();
        await item(STAYS, 1, 80);
        await using scorings = await watch(env.TRIAL);
        await orm(env.DB)
            .update(schema.userDislike)
            .set({ kinds: ['watch'] })
            .where(eq(schema.userDislike.id, 1));

        const response = await send('POST', '/api/trial', {
            note: NOTE,
            dislikes: [{ id: 1, name: 'Sport', description: 'Any of it.', kinds: null }],
        });

        expect(valibot.parse(TRIAL, await response.json()).proposal.dislikes).toMatchObject([{ kinds: null }]);
        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
    });

    it('is refused while one is scoring, and replaces one that has finished', async () => {
        model();
        await item(STAYS, 1, 80);
        const database = orm(env.DB);
        await database.insert(schema.trial).values({ id: 1, username: 'ada', proposal: '{}', base: '{}' });

        await expect(refused('POST', '/api/trial', { note: NOTE })).resolves.toBe(409);

        await database.update(schema.trial).set({ finishedAt: '2026-12-07T08:00:00.000Z' as Moment, outcome: '{}' });
        await database.insert(schema.trialScore).values({
            trialId: 1,
            itemId: STAYS,
            score: 10,
            category: 'Other',
            topic: 'Other',
            reason: '',
            model: 'm',
        });
        await tried({});

        await expect(trial()).resolves.toMatchObject({ id: 2, state: 'ready', scored: 1 });
        await expect(
            database.select({ score: schema.trialScore.score }).from(schema.trialScore).all(),
        ).resolves.toStrictEqual([{ score: 80 }]);
    });

    it('starts one, of two started at once, so that only one is paid for', async () => {
        const asked = model();
        await item(STAYS, 1, 80);
        const database = orm(env.DB);
        await database.insert(schema.trial).values({
            username: 'ada',
            proposal: '{}',
            base: '{}',
            finishedAt: '2026-12-07T08:00:00.000Z' as Moment,
            outcome: '{}',
        });
        await using scorings = await watch(env.TRIAL);
        const other = vi.fn<() => Promise<number>>(async () =>
            refused('POST', '/api/trial', { note: 'The other.', dislikes: [DULL] }),
        );

        await expect(refused('POST', '/api/trial', { note: NOTE }, interrupted(other))).resolves.toBe(409);

        expect(other).toHaveResolvedWith(202);
        const started = await scorings.get();
        expect(started).toHaveLength(1);
        await started[0]?.waitForStatus('complete');
        expect(asked.messages).toHaveLength(1);
        await expect(trial()).resolves.toMatchObject({ state: 'ready', note: 'The other.' });
    });
});

describe('scoring a trial', () => {
    it('scores each item in a step of its own, and tries again only the one that failed', async () => {
        for (const id of [STAYS, LEAVES, JOINS]) {
            await item(id, 1, 80);
        }
        const asked = model();
        await using scorings = await watch(env.TRIAL);
        await scorings.modifyAll(async (modifier) => {
            await modifier.disableRetryDelays();
            await modifier.mockStepError({ name: `score ada ${LEAVES}` }, new Error('internal workflows error'), 1);
        });

        const response = await send('POST', '/api/trial', { note: NOTE });
        await response.body?.cancel();

        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
        await expect(trial()).resolves.toMatchObject({ state: 'ready', scored: 3, unscored: 0, stopped: [] });
        expect(asked.messages).toHaveLength(3);
    });

    it('keeps the scores of the others when one fails for good', async () => {
        for (const id of [STAYS, LEAVES, JOINS]) {
            await item(id, 1, 80);
        }
        model();
        await using scorings = await watch(env.TRIAL);
        await scorings.modifyAll(async (modifier) => {
            await modifier.disableRetryDelays();
            await modifier.mockStepError({ name: `score ada ${STAYS}` }, new Error('a fault'));
        });

        const response = await send('POST', '/api/trial', { note: NOTE });
        await response.body?.cancel();

        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
        await expect(trial()).resolves.toMatchObject({ state: 'ready', scored: 2, unscored: 1, stopped: ['a fault'] });
    });

    it('fails, and logs why, when it stops before it can score', async () => {
        await item(STAYS, 1, 80);
        const error = vi.spyOn(console, 'error').mockReturnValue();
        await using scorings = await watch(env.TRIAL);
        await scorings.modifyAll(async (modifier) => {
            await modifier.disableRetryDelays();
            await modifier.mockStepError({ name: 'choose what to score' }, new Error('a fault'));
        });

        const response = await send('POST', '/api/trial', { note: NOTE });
        await response.body?.cancel();

        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('errored');
        expect(error.mock.calls).toStrictEqual([[{ event: 'trial_failed', error: 'a fault' }]]);
        await expect(trial()).resolves.toMatchObject({ state: 'failed' });
    });
});

describe('a trial that has been scored', () => {
    beforeEach(async () => {
        await item(STAYS, 1, 70);
        await item(LEAVES, 1, 75);
        await item(JOINS, 1, 30);
        await item(RISES, 1, 60);
        await item(CLOSED, 1, 90);
        await close(CLOSED, 1);
    });

    it('scored what the reading view could show under the proposal, and changed nothing live', async () => {
        const asked = model({ [STAYS]: 72, [LEAVES]: 20, [JOINS]: 85, [RISES]: 95 });
        const before = await readingView();

        await tried({ dislikes: [{ id: 1, name: 'Sport', description: 'Any of it.' }, DULL] });

        expect(asked.prompts).toHaveLength(4);
        expect(asked.prompts[0]).toContain('**Columns**: One writer on the week.');
        // Nothing of it but that there is now a trial.
        await expect(readingView()).resolves.toStrictEqual({ ...before, trial: expect.anything() as unknown });
        const database = orm(env.DB);
        await expect(database.select().from(schema.userDislike).all()).resolves.toHaveLength(1);
        await expect(database.select().from(schema.settingsChange).all()).resolves.toStrictEqual([]);
        await expect(database.select().from(schema.preferencesVersion).all()).resolves.toHaveLength(1);
        const scored = await database.select({ id: schema.trialScore.itemId }).from(schema.trialScore).all();
        expect(scored.map(({ id }) => id).toSorted()).toStrictEqual([STAYS, LEAVES, JOINS, RISES]);
    });

    it('scores each item in a request of its own, as the daily run does', async () => {
        const asked = model({ [STAYS]: 72, [LEAVES]: 20, [JOINS]: 85, [RISES]: 95 });

        await tried({});

        expect(asked.messages).toHaveLength(4);
        expect(asked.messages.every((content) => /^Score this item\.\n{2}id: \d+\n/v.test(content))).toBe(true);
        expect(asked.prompts.every((prompt) => prompt.includes('You will be given one item'))).toBe(true);
        const { comparison, ...rest } = await trial();
        expect(rest).toMatchObject({ state: 'ready', scored: 4, unscored: 0, stopped: [] });
        expect(comparison?.joins.map(({ id, trial: under }) => [id, under.score])).toStrictEqual([[JOINS, 85]]);
        expect(comparison?.leaves.map(({ id, trial: under }) => [id, under.score])).toStrictEqual([[LEAVES, 20]]);
    });

    it('scores by the text about the user and their own likes and dislikes once it proposes one', async () => {
        const asked = model({ [STAYS]: 72, [LEAVES]: 20, [JOINS]: 49, [RISES]: 95 });
        const weather = { name: 'Weather', description: 'Forecasts.', kinds: ['read'] };
        // For videos alone, and every item here is an article.
        const trailers = { name: 'Trailers', description: 'For films.', kinds: ['watch'] };

        await tried({ about: 'Reads slowly.', dislikes: [weather, trailers, DULL] });

        expect(asked.messages).toHaveLength(4);
        expect(asked.prompts[0]).toContain('- **Weather**: Forecasts.\n- **Columns**: One writer on the week.');
        const database = orm(env.DB);
        const { trialScore } = schema;
        await expect(
            database
                .select({ form: trialScore.form, likes: trialScore.likes, dislikes: trialScore.dislikes })
                .from(trialScore)
                .where(eq(trialScore.itemId, LEAVES))
                .all(),
        ).resolves.toStrictEqual([{ form: 'article', likes: [], dislikes: ['Columns'] }]);
        const { leftOut } = await trialReadingView();
        expect(leftOut.map(({ reason }) => reason)).toStrictEqual(['Columns']);

        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(204);

        await expect(
            database
                .select({ category: schema.score.category, dislikes: schema.score.dislikes })
                .from(schema.score)
                .where(eq(schema.score.itemId, LEAVES))
                .all(),
        ).resolves.toStrictEqual([{ category: 'Columns', dislikes: ['Columns'] }]);
    });

    it('says what would now make the cut, what no longer would and what would move', async () => {
        // Left out for a dislike now, and scored 80 by the trial.
        await item(BACK, 1, 30, { category: 'Sport' });
        model({ [STAYS]: 72, [LEAVES]: 20, [JOINS]: 85, [RISES]: 95 });

        await tried({ dislikes: [{ id: 1, name: 'Sport', description: 'Any of it.' }, DULL] });

        const compared = (id: string, now: [number, string], under: [number, string]): object => ({
            id,
            tab: 'read',
            link: `https://paper.example/${id}`,
            title: `Title of ${id}`,
            source: 'Paper',
            publishedOn: '2026-12-07',
            now: { score: now[0], category: now[1], reason: `Reason for ${id}` },
            trial: { score: under[0], category: under[1], reason: `Tried ${id}.` },
        });
        const joins = compared(JOINS, [30, 'Other'], [85, 'keep']);
        const back = compared(BACK, [30, 'Sport'], [80, 'keep']);
        const leaves = compared(LEAVES, [75, 'keep'], [20, 'Columns']);
        const rises = compared(RISES, [60, 'keep'], [95, 'keep']);
        const { comparison, ...rest } = await trial();
        expect(rest).toMatchObject({ state: 'ready', error: null, scored: 5, unscored: 0, stopped: [] });
        expect(comparison).toStrictEqual({
            madeCut: { now: 3, trial: 4 },
            joins: [joins, back],
            leaves: [leaves],
            moved: [rises],
            // The same changes as the trial's page lists them, each in one list: what a dislike decides goes by the
            // dislike, and the rest by how far it moved, whether or not it crosses the cut.
            nowLeftOut: [leaves],
            noLongerLeftOut: [back],
            movedUp: [joins, rises],
            movedDown: [],
        });
    });

    it('names only the ten that moved most each way, and none that moved less than ten', async () => {
        const falls = Array.from({ length: 12 }, (_unused, index) => `1${String(index).padStart(9, '0')}`);
        const scores: Record<string, number> = { [STAYS]: 61, [LEAVES]: 75, [JOINS]: 30, [RISES]: 60 };
        for (const [index, id] of falls.entries()) {
            await item(id, 1, 95);
            scores[id] = 80 - index;
        }
        model(scores);

        await tried({});

        const { comparison } = await trial();
        // The furthest fallen first, and STAYS, which fell nine, nowhere.
        expect(comparison?.movedDown.map(({ id }) => id)).toStrictEqual(falls.toReversed().slice(0, 10));
        expect(comparison?.movedUp).toStrictEqual([]);
    });

    it('shows the reading view as it would be', async () => {
        model({ [STAYS]: 72, [LEAVES]: 20, [JOINS]: 85, [RISES]: 95 });

        await tried({ dislikes: [DULL] });

        const under = await trialReadingView();
        expect(under.items.map(({ id, why }) => [id, why])).toStrictEqual([
            [RISES, `Tried ${RISES}.`],
            [JOINS, `Tried ${JOINS}.`],
            [STAYS, `Tried ${STAYS}.`],
        ]);
        expect(under.leftOut).toMatchObject([{ reason: 'Columns', items: [{ id: LEAVES, why: `Tried ${LEAVES}.` }] }]);
    });

    it('fails when nothing could be scored', async () => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
            const error = { type: 'authentication_error', message: 'invalid x-api-key' };
            return Response.json({ type: 'error', error }, { status: 401 });
        });

        await tried({ dislikes: [DULL] });

        await expect(trial()).resolves.toMatchObject({ state: 'failed', scored: 0, unscored: 4, comparison: null });
        expect((await trial()).error).toContain('invalid x-api-key');
    });

    it('is removed with its scores when it is rejected', async () => {
        model();
        await tried({ dislikes: [DULL] });

        await expect(refused('DELETE', '/api/trial')).resolves.toBe(204);

        await expect(refused('GET', '/api/trial')).resolves.toBe(404);
        await expect(refused('GET', '/api/trial/reading-view')).resolves.toBe(404);
        await expect(refused('DELETE', '/api/trial')).resolves.toBe(404);
        await expect(orm(env.DB).select().from(schema.trialScore).all()).resolves.toStrictEqual([]);
    });
});

describe('a trial that never said how its scoring ended', () => {
    it('has failed once it has been silent for an hour', async () => {
        const at = momentOf(new Date(Date.now() - 61 * 60 * 1000));
        await orm(env.DB)
            .insert(schema.trial)
            .values({ username: 'ada', proposal: '{}', base: '{}', createdAt: at, updatedAt: at });

        await expect(trial()).resolves.toMatchObject({ state: 'failed', error: 'The trial did not finish scoring' });
    });
});

describe('accepting a trial', () => {
    beforeEach(async () => {
        await item(STAYS, 1, 70);
        await item(LEAVES, 1, 75);
        await item(CLOSED, 1, 90);
        await close(CLOSED, 1);
    });

    it('makes the proposal the preferences and the reading view the one the trial showed', async () => {
        model({ [STAYS]: 72, [LEAVES]: 20 });
        await tried({
            note: 'Fewer columns.',
            dislikes: [DULL, { id: 1, name: 'Sport', description: 'All of it.' }],
        });
        const shown = await trialReadingView();

        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(204);

        await expect(readingView()).resolves.toStrictEqual({ ...shown, trial: null });
        await expect(refused('GET', '/api/trial')).resolves.toBe(404);
        const database = orm(env.DB);
        const dislikes = await database.select().from(schema.userDislike).orderBy(schema.userDislike.position).all();
        expect(dislikes).toMatchObject([
            { name: 'Columns', description: 'One writer on the week.', position: 0 },
            { id: 1, name: 'Sport', description: 'All of it.', position: 1 },
        ]);
        const changes = await database.select().from(schema.settingsChange).orderBy(schema.settingsChange.id).all();
        expect(changes.map(({ operation, username, via, why }) => [operation, username, via, why])).toStrictEqual([
            ['dislike.add', 'ada', 'session', 'Fewer columns.'],
            ['dislike.edit', 'ada', 'session', 'Fewer columns.'],
            ['dislike.reorder', 'ada', 'session', 'Fewer columns.'],
        ]);
        const versions = await database.select().from(schema.preferencesVersion).all();
        expect(versions).toHaveLength(2);
        expect(versions[1]?.snapshot).toContain('One writer on the week.');
        const scores = await database.select().from(schema.score).orderBy(schema.score.itemId).all();
        expect(scores.map((row) => [row.itemId, row.score, row.reason, row.preferencesVersionId])).toStrictEqual([
            [STAYS, 72, `Tried ${STAYS}.`, 2],
            [LEAVES, 20, `Tried ${LEAVES}.`, 2],
            [CLOSED, 90, `Reason for ${CLOSED}`, 1],
        ]);
        await expect(database.select().from(schema.trialScore).all()).resolves.toStrictEqual([]);
    });

    it("changes no score of another user's, nor scores what is theirs alone", async () => {
        await item(JOINS, 2, 30, { users: ['grace'] });
        const database = orm(env.DB);
        const { score } = schema;
        await database.run(sql`
            INSERT INTO score (username, item_id, score, category, topic, reason, model, preferences_version_id)
            SELECT 'grace', item_id, 33, category, topic, reason, model, preferences_version_id
            FROM score WHERE item_id = ${STAYS}
        `);
        await database.update(schema.follow).set({ active: false }).where(eq(schema.follow.sourceId, 2));
        const graces = async (): Promise<unknown> =>
            database.select().from(score).where(eq(score.username, 'grace')).all();
        const before = await graces();
        const asked = model({ [STAYS]: 72, [LEAVES]: 20 });

        await tried({ dislikes: [DULL] });
        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(204);

        expect(asked.messages).toHaveLength(2);
        await expect(graces()).resolves.toStrictEqual(before);
        expect(before).toHaveLength(2);
    });

    it('is for the one whose trial it is: no other user can see, accept or reject it', async () => {
        model();
        await tried({ dislikes: [DULL] });
        const asGrace = async (method: string, path: string): Promise<number> => {
            const response = await callAsUser(path, { method, headers: { origin: ORIGIN } }, 'grace');
            await response.body?.cancel();
            return response.status;
        };

        await expect(asGrace('GET', '/api/trial')).resolves.toBe(404);
        // Their own reading view says that they have it, and how it stands; nobody else's says anything of it.
        const { id } = await trial();
        await expect(readingView()).resolves.toMatchObject({ trial: { id, note: NOTE, state: 'ready' } });
        await expect(readingView('grace')).resolves.toMatchObject({ trial: null });
        await expect(asGrace('GET', '/api/trial/reading-view')).resolves.toBe(404);
        await expect(asGrace('POST', '/api/trial/accept')).resolves.toBe(404);
        await expect(asGrace('DELETE', '/api/trial')).resolves.toBe(404);

        await expect(trial()).resolves.toMatchObject({ state: 'ready', proposal: { dislikes: [DULL] } });
    });

    it('makes the text about the user the one it proposed, and leaves the lists alone', async () => {
        model();
        await tried({ about: 'Reads slowly.', note: 'Their own words.' });
        await expect(orm(env.DB).select().from(schema.aboutUser).all()).resolves.toStrictEqual([]);

        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(204);

        const database = orm(env.DB);
        await expect(database.select().from(schema.aboutUser).all()).resolves.toMatchObject([
            { username: 'ada', body: 'Reads slowly.' },
        ]);
        await expect(database.select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { operation: 'about.set', why: 'Their own words.' },
        ]);
        await expect(database.select().from(schema.userDislike).all()).resolves.toHaveLength(1);
    });

    it('removes a row the proposal leaves out', async () => {
        model();
        await tried({ dislikes: [] });

        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(204);

        const database = orm(env.DB);
        await expect(database.select().from(schema.userDislike).all()).resolves.toStrictEqual([]);
        await expect(database.select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { operation: 'dislike.remove', subjectId: 1 },
        ]);
    });

    it('is refused when there is none, and while it is scoring', async () => {
        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(404);

        await orm(env.DB).insert(schema.trial).values({ username: 'ada', proposal: '{}', base: '{}' });

        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(409);
    });

    it('is refused once the preferences are not what they were as it started', async () => {
        model({ [LEAVES]: 20 });
        await tried({ dislikes: [DULL] });
        const database = orm(env.DB);
        await database
            .insert(schema.userDislike)
            .values({ username: 'ada', name: 'Weather', description: 'Forecasts.', position: 1 });

        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(409);

        await expect(database.select().from(schema.userDislike).all()).resolves.toHaveLength(2);
        await expect(trial()).resolves.toMatchObject({ state: 'ready' });
        await expect(database.select({ score: schema.score.score }).from(schema.score).all()).resolves.toStrictEqual([
            { score: 70 },
            { score: 75 },
            { score: 90 },
        ]);
    });

    it('has two rows trade names', async () => {
        model();
        const database = orm(env.DB);
        await database.insert(schema.userDislike).values({ username: 'ada', ...DULL, position: 1 });
        await tried({
            dislikes: [
                { id: 1, name: 'Columns', description: 'Any of it.' },
                { id: 2, name: 'Sport', description: 'All of it.' },
            ],
        });

        await expect(refused('POST', '/api/trial/accept')).resolves.toBe(204);

        const { userDislike } = schema;
        await expect(
            database.select({ id: userDislike.id, name: userDislike.name }).from(userDislike).all(),
        ).resolves.toStrictEqual([
            { id: 1, name: 'Columns' },
            { id: 2, name: 'Sport' },
        ]);
    });

    /** What accepting changes, all of which is to be as it was when it is refused. */
    async function held(): Promise<unknown> {
        const database = orm(env.DB);
        const { aboutUser, preferencesVersion, score, settingsChange, userDislike } = schema;
        return Promise.all([
            database.select().from(aboutUser).all(),
            database.select().from(userDislike).all(),
            database.select().from(settingsChange).all(),
            database.select().from(preferencesVersion).all(),
            database.select().from(score).all(),
        ]);
    }

    it('is done once when it is pressed twice at once', async () => {
        model({ [LEAVES]: 20 });
        await tried({ about: 'Reads slowly.', dislikes: [DULL] });
        const first = vi.fn<() => Promise<number>>(async () => refused('POST', '/api/trial/accept'));

        await expect(refused('POST', '/api/trial/accept', undefined, interrupted(first))).resolves.toBe(404);

        expect(first).toHaveResolvedWith(204);
        const changes = await orm(env.DB).select().from(schema.settingsChange).all();
        expect(changes.map(({ operation }) => operation)).toStrictEqual(['about.set', 'dislike.remove', 'dislike.add']);
    });

    it('changes nothing when the trial is rejected at that moment', async () => {
        model({ [LEAVES]: 20 });
        await tried({ about: 'Reads slowly.', dislikes: [DULL] });
        const before = await held();
        const DB = interrupted(async () => refused('DELETE', '/api/trial'));

        await expect(refused('POST', '/api/trial/accept', undefined, DB)).resolves.toBe(404);

        await expect(held()).resolves.toStrictEqual(before);
    });

    it('is refused, with the trial kept, when the preferences change at that moment', async () => {
        model({ [LEAVES]: 20 });
        await tried({ about: 'Reads slowly.', dislikes: [DULL] });
        const DB = interrupted(async () => refused('PUT', '/api/settings/about', { about: 'Reads fast.' }));

        await expect(refused('POST', '/api/trial/accept', undefined, DB)).resolves.toBe(409);

        const database = orm(env.DB);
        await expect(database.select().from(schema.settingsChange).all()).resolves.toHaveLength(1);
        await expect(database.select().from(schema.aboutUser).all()).resolves.toMatchObject([{ body: 'Reads fast.' }]);
        await expect(database.select().from(schema.userDislike).all()).resolves.toMatchObject([{ name: 'Sport' }]);
        await expect(trial()).resolves.toMatchObject({ state: 'ready' });
    });
});
