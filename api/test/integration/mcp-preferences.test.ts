import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { addUsers, connect, listTools, publishApp, useTool } from '../mcp';
import { MODEL, judgment, message } from '../model';
import { close, item, sources } from '../reading-view';
import { watch } from '../workflows';

const DULL = { name: 'Columns', description: 'One writer on the week.' };
const PROPOSAL = { about: 'Reads slowly.', dislikes: [DULL], note: 'Fewer columns' };

/** The scoring model, which scores every item 20 and finds it the dislike the proposals here add. */
function model(): Response {
    return Response.json(message(judgment({ exclusions: [DULL.name], reason: 'Dull.', score: 20 })));
}

async function ask(token: string, name: string, input: Record<string, unknown> = {}): Promise<unknown> {
    const { text } = await useTool(token, name, input);
    return valibot.parse(valibot.pipe(valibot.string(), valibot.parseJson()), text);
}

let ada = '';
let grace = '';

beforeEach(async () => {
    await sources();
    await addUsers('grace');
    publishApp('Test app', { [MODEL]: model });
    await item('0000000001', 1, 70);
    await item('0000000002', 1, 80);
    await item('0000000003', 1, 90);
    await close('0000000003', 1);
    ({ access_token: ada } = await connect('ada'));
    ({ access_token: grace } = await connect('grace'));
});

describe('trying a change to the preferences', () => {
    it('starts nothing for less than it costs, and says what that is', async () => {
        await expect(ask(ada, 'get_preferences')).resolves.toMatchObject({ trialCostInCents: 1 });

        const answer = await useTool(ada, 'try_preferences', { ...PROPOSAL, agreedCents: 0 });

        expect(answer).toStrictEqual({
            text: 'It would cost 1 cents. Ask the person whether to go ahead at that.',
            isError: true,
        });
        await expect(orm(env.DB).select().from(schema.trial).all()).resolves.toStrictEqual([]);
    });

    it('starts nothing until a cost has been agreed to', async () => {
        const { isError } = await useTool(ada, 'try_preferences', PROPOSAL);

        expect(isError).toBe(true);
        await expect(orm(env.DB).select().from(schema.trial).all()).resolves.toStrictEqual([]);
    });

    it('scores it for whoever signed in, changes nothing, and answers where to see it', async () => {
        await using scorings = await watch(env.TRIAL);

        const started = await ask(ada, 'try_preferences', { ...PROPOSAL, agreedCents: 1 });

        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
        const [row] = await orm(env.DB).select().from(schema.trial).all();
        const page = `${env.SITE_ORIGIN}/trial/${String(row?.id)}`;
        expect(started).toStrictEqual({
            changes: {
                about: 'added',
                dislikes: { added: [DULL.name], removed: [], changed: [], reordered: false },
            },
            items: 2,
            costInCents: 1,
            page,
        });
        expect(row).toMatchObject({ username: 'ada', note: 'Fewer columns' });
        await expect(ask(ada, 'get_trial')).resolves.toMatchObject({
            state: 'ready',
            page,
            scored: 2,
            noLongerLeftOut: { count: 0, items: [] },
            nowLeftOut: { count: 2, items: [{ now: { score: 80 }, trial: { score: 20, category: 'Columns' } }, {}] },
            mostMovedUp: { count: 0, items: [] },
            mostMovedDown: { count: 0, items: [] },
        });
        await expect(useTool(grace, 'get_trial')).resolves.toStrictEqual({
            text: 'There is no trial. try_preferences starts one.',
            isError: true,
        });
        await expect(orm(env.DB).select().from(schema.userDislike).all()).resolves.toStrictEqual([]);
    });

    it('answers one list of items alone, with the reasons, from where it is asked to', async () => {
        await using scorings = await watch(env.TRIAL);
        await ask(ada, 'try_preferences', { ...PROPOSAL, agreedCents: 1 });
        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');

        const brief = await useTool(ada, 'get_trial');
        const rest = await ask(ada, 'get_trial', { group: 'nowLeftOut', after: 1 });

        expect(brief.text).not.toContain('Dull.');
        expect(rest).toMatchObject({
            group: 'nowLeftOut',
            count: 2,
            items: [{ now: { score: 70 }, trial: { score: 20, reason: 'Dull.' } }],
        });
        expect(rest).toHaveProperty('items.length', 1);
    });

    it('keeps a trial that waits to be decided on until told to replace it', async () => {
        await using scorings = await watch(env.TRIAL);
        await ask(ada, 'try_preferences', { ...PROPOSAL, agreedCents: 1 });
        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
        const again = { about: 'Reads fast.', note: 'Faster', agreedCents: 1 };

        const refused = await useTool(ada, 'try_preferences', again);
        const waiting = await ask(ada, 'get_preferences');
        const replaced = await useTool(ada, 'try_preferences', { ...again, replacesWaiting: true });
        await (await scorings.get())[1]?.waitForStatus('complete');

        expect(refused).toStrictEqual({
            text: 'An earlier trial, "Fewer columns", is ready and not yet accepted or rejected. This would remove it.',
            isError: true,
        });
        expect(waiting).toMatchObject({ waitingTrial: { note: 'Fewer columns' } });
        expect(replaced.isError).toBe(false);
        await expect(orm(env.DB).select().from(schema.trial).all()).resolves.toMatchObject([{ note: 'Faster' }]);
    });

    it('says which rows a change would add, remove, change and reorder', async () => {
        await using scorings = await watch(env.TRIAL);
        const row = (id: number, name: string): typeof schema.userDislike.$inferInsert => ({
            id,
            username: 'ada',
            name,
            description: `About ${name}`,
            position: id,
        });
        await orm(env.DB)
            .insert(schema.userDislike)
            .values([row(1, 'Sport'), row(2, 'Crime'), row(3, 'Weather')]);

        const started = await ask(ada, 'try_preferences', {
            dislikes: [
                { id: 3, name: 'Weather', description: 'Forecasts' },
                { id: 1, name: 'Sport', description: 'About Sport' },
                DULL,
            ],
            note: 'Tidied',
            agreedCents: 1,
        });
        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');

        expect(started).toMatchObject({
            changes: {
                dislikes: {
                    added: ['Columns'],
                    removed: ['Crime'],
                    changed: [{ row: 'Weather', fields: ['description'] }],
                    reordered: true,
                },
            },
        });
    });

    it('refuses a row that is not the user’s', async () => {
        await expect(
            useTool(ada, 'try_preferences', { dislikes: [{ ...DULL, id: 99 }], note: 'Not mine', agreedCents: 1 }),
        ).resolves.toStrictEqual({ text: 'No dislike has the id 99', isError: true });
    });

    it('offers no way to accept a trial', async () => {
        const tools = await listTools(ada);

        expect(tools.filter(({ name }) => name.includes('accept'))).toStrictEqual([]);
    });
});

describe('looking up the preferences', () => {
    it('answers those of whoever signed in alone', async () => {
        await orm(env.DB)
            .insert(schema.userDislike)
            .values({ username: 'ada', ...DULL, position: 0 });

        await expect(ask(ada, 'get_preferences')).resolves.toMatchObject({ about: null, dislikes: [DULL] });
        await expect(ask(grace, 'get_preferences')).resolves.toStrictEqual({
            about: null,
            likes: [],
            dislikes: [],
            trialCostInCents: 0,
            waitingTrial: null,
        });
    });
});
