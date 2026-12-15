import { type Compared, type Settings, TRIAL_BODY } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { Refused } from '../../settings/changes';
import { readSettings } from '../../settings/read';
import { readTrial, startTrial, trialCost } from '../../trial/trial';
import { tool } from '../tool';

/** How many items it names of those that would come in, go or move. */
const NAMED_MAX = 40;

/** Where the person sees the reading view under a trial, and accepts or rejects it. */
function previewOf(env: Env, id: number): string {
    return `${env.SITE_ORIGIN}/?trial=${String(id)}`;
}

/** Some of the items a trial changes, with how many there are. */
function named(items: readonly Compared[]): { count: number; items: object[] } {
    return {
        count: items.length,
        items: items.slice(0, NAMED_MAX).map(({ title, source, now, trial }) => ({ title, source, now, trial })),
    };
}

export const getPreferences = tool({
    name: 'get_preferences',
    title: 'Look up your preferences',
    description:
        'What the news is told about the person to rank by: the text about them, then their interests, what they want left out, their style rules and examples, each list in its order. Use it when asked why something is shown or hidden, and always before try_preferences, whose lists are written from these. trialCostInCents is what trying a change would cost now. When there is a text about them, the interests and what they want left out are all it goes by besides, and style rules and examples are not used.',
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }): Promise<Omit<Settings, 'sources'> & { trialCostInCents: number }> => {
        const database = orm(env.DB);
        const [live, { cents }] = await Promise.all([
            readSettings(database, actor.reader),
            trialCost(database, actor.reader, new Date()),
        ]);
        return {
            about: live.about,
            interests: live.interests,
            exclusions: live.exclusions,
            styleRules: live.styleRules,
            examples: live.examples,
            trialCostInCents: cents,
        };
    },
});

export const getTrial = tool({
    name: 'get_trial',
    title: 'See how a trial turned out',
    description:
        "How the person's trial of a change to their preferences stands: scoring, ready or failed and, once ready, which items it would bring in, drop or move, each with its score now and under the trial, and the address where they can see it and accept or reject it. A few items change whenever anything is scored again, so not every one is the change's doing. Accepting is the person's to do there; no tool does it.",
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }) => {
        const trial = await readTrial(orm(env.DB), actor.reader, new Date());
        if (trial === null) {
            throw new Refused(404, 'There is no trial. try_preferences starts one.');
        }
        const { id, state, startedAt, note, error, scored, unscored, stopped, comparison } = trial;
        return {
            state,
            startedAt,
            note,
            error,
            scored,
            unscored,
            problems: stopped.slice(0, NAMED_MAX),
            preview: previewOf(env, id),
            madeTheCut: comparison?.madeCut ?? null,
            wouldComeIn: comparison === null ? null : named(comparison.joins),
            wouldGo: comparison === null ? null : named(comparison.leaves),
            wouldMove: comparison === null ? null : named(comparison.moved),
        };
    },
});

export const tryPreferences = tool({
    name: 'try_preferences',
    title: 'Try a change to your preferences',
    description:
        'Tries a change to what the news is told about the person, without making it: everything they could still be shown is scored under the change, and they see the result and accept or reject it at the address this answers. It costs money. Call get_preferences first, which says how much as trialCostInCents: tell the person the change and the cost, and call this only once they agree to both. A list given is the whole list as it would be, in its order: keep the id of each row that stays, leave the id out of a new one, and leave a row out to remove it. A row that stays keeps what it has of any field left out. A list not given stays as it is. It replaces an earlier trial that has finished. Scoring takes up to a quarter of an hour; get_trial says when it is ready.',
    access: 'full',
    input: valibot.strictObject({
        ...TRIAL_BODY.entries,
        agreedCents: valibot.pipe(
            valibot.number(),
            valibot.description('The cost in US cents the person agreed to. It is refused if it would now cost more.'),
        ),
    }),
    run: async ({ agreedCents, ...body }, { env, actor }) => {
        const now = new Date();
        const { items, cents } = await trialCost(orm(env.DB), actor.reader, now);
        if (agreedCents < cents) {
            throw new Refused(409, `It would cost ${String(cents)} cents. Ask the person whether to go ahead at that.`);
        }
        const { id } = await startTrial(env, actor.reader, body, now);
        return { items, costInCents: cents, preview: previewOf(env, id) };
    },
});
