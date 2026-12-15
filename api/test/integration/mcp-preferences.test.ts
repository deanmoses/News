import { introspectWorkflow } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { addUsers, connect, listTools, publishApp, useTool } from '../mcp';
import { close, item, sources } from '../reading-view';

const DULL = { name: 'Columns', description: 'One writer on the week.' };
const PROPOSAL = { about: 'Reads slowly.', exclusions: [DULL], note: 'Fewer columns' };

/** The scoring model, which scores every item 20 and finds it the dislike the proposals here add. */
function model(): Response {
    const said = {
        form: 'article',
        exclusions: [DULL.name],
        interests: [],
        topic: 'Science',
        reason: 'Dull.',
        score: 20,
    };
    return Response.json({
        type: 'message',
        role: 'assistant',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(said) }],
        usage: { input_tokens: 100, output_tokens: 20 },
    });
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
    publishApp('Test app', { 'https://api.anthropic.com/v1/messages': model });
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
        await using scorings = await introspectWorkflow(env.TRIAL);

        const started = await ask(ada, 'try_preferences', { ...PROPOSAL, agreedCents: 1 });

        const [scoring] = await scorings.get();
        await scoring?.waitForStatus('complete');
        const [row] = await orm(env.DB).select().from(schema.trial).all();
        const preview = `${env.SITE_ORIGIN}/?trial=${String(row?.id)}`;
        expect(started).toStrictEqual({ items: 2, costInCents: 1, preview });
        expect(row).toMatchObject({ username: 'ada', note: 'Fewer columns' });
        await expect(ask(ada, 'get_trial')).resolves.toMatchObject({
            state: 'ready',
            preview,
            scored: 2,
            wouldComeIn: { count: 0, items: [] },
            wouldGo: { count: 2, items: [{ now: { score: 80 }, trial: { score: 20, category: 'Columns' } }, {}] },
        });
        await expect(useTool(grace, 'get_trial')).resolves.toStrictEqual({
            text: 'There is no trial. try_preferences starts one.',
            isError: true,
        });
        await expect(orm(env.DB).select().from(schema.exclusion).all()).resolves.toStrictEqual([]);
    });

    it('refuses a row that is not the reader’s', async () => {
        await expect(
            useTool(ada, 'try_preferences', { exclusions: [{ ...DULL, id: 99 }], note: 'Not mine', agreedCents: 1 }),
        ).resolves.toStrictEqual({ text: 'No exclusion has the id 99', isError: true });
    });

    it('offers no way to accept a trial', async () => {
        const tools = await listTools(ada);

        expect(tools.filter(({ name }) => name.includes('accept'))).toStrictEqual([]);
    });
});

describe('looking up the preferences', () => {
    it('answers those of whoever signed in alone', async () => {
        await orm(env.DB)
            .insert(schema.exclusion)
            .values({ username: 'ada', ...DULL, position: 0 });

        await expect(ask(ada, 'get_preferences')).resolves.toMatchObject({ about: null, exclusions: [DULL] });
        await expect(ask(grace, 'get_preferences')).resolves.toStrictEqual({
            about: null,
            interests: [],
            exclusions: [],
            styleRules: [],
            examples: [],
            trialCostInCents: 1,
        });
    });
});
