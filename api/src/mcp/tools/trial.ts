import { type Compared, FILLED, type Settings, TRIAL_BODY } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { Refused } from '../../settings/changes';
import { readSettings } from '../../settings/read';
import { estimateTrial, readTrial, startTrial } from '../../trial/trial';
import { tool } from '../tool';

/** How many items it names of those that would come in, go or move. */
const NAMED_MAX = 40;

const { about, interests, exclusions, styleRules, examples } = TRIAL_BODY.entries;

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
        'What the news is told about the person to rank by: the text about them, then their interests, what they want left out, their style rules and examples, each list in its order. Use it when asked why something is shown or hidden, and always before try_preferences, whose lists are written from these. When there is a text about them, the interests and what they want left out are all it goes by besides, and style rules and examples are not used.',
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }): Promise<Omit<Settings, 'sources'>> => {
        const live = await readSettings(orm(env.DB), actor.reader);
        return {
            about: live.about,
            interests: live.interests,
            exclusions: live.exclusions,
            styleRules: live.styleRules,
            examples: live.examples,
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
        'Tries a change to what the news is told about the person, without making it: everything they could still be shown is scored under the change, and they see the result and accept or reject it at the address this answers. It costs money. Call it first without agreedCents: nothing starts, and it answers what it would cost. Tell the person that, and only once they agree call it again with the same change and agreedCents. Call get_preferences first. A list given is the whole list as it would be, in its order: keep the id of each row that stays, leave the id out of a new one, and leave a row out to remove it. A list not given stays as it is. An interest or exclusion that is only for articles (read), videos (watch) or podcasts (listen) names those in kinds; null is every kind. It replaces an earlier trial that has finished. Scoring takes up to a quarter of an hour; get_trial says when it is ready.',
    access: 'full',
    input: valibot.strictObject({
        about: valibot.optional(
            valibot.pipe(
                about.wrapped,
                valibot.description('Who the person is as a reader, in plain English; null to take the text away.'),
            ),
        ),
        interests: valibot.optional(
            valibot.pipe(interests.wrapped, valibot.description('What they like, most liked first.')),
        ),
        exclusions: valibot.optional(
            valibot.pipe(
                exclusions.wrapped,
                valibot.description(
                    'What they want left out, the most disliked last. Describe each as a kind of coverage, not a list of words.',
                ),
            ),
        ),
        styleRules: valibot.optional(
            valibot.pipe(
                styleRules.wrapped,
                valibot.description('Rules of style. Not used when there is a text about the person.'),
            ),
        ),
        examples: valibot.optional(
            valibot.pipe(
                examples.wrapped,
                valibot.description('Pieces they liked or did not. Not used when there is a text about the person.'),
            ),
        ),
        note: valibot.pipe(FILLED, valibot.description('What is being tried, in a few words, shown over the preview.')),
        agreedCents: valibot.optional(
            valibot.pipe(
                valibot.number(),
                valibot.description('The cost in US cents the person agreed to. Leave it out until they have.'),
            ),
        ),
    }),
    run: async ({ agreedCents, ...body }, { env, actor }) => {
        const now = new Date();
        const { items, cents } = await estimateTrial(orm(env.DB), actor.reader, body, now);
        if (agreedCents === undefined || agreedCents < cents) {
            return {
                started: false,
                items,
                costInCents: cents,
                next: 'Ask the person whether to go ahead at this cost',
            };
        }
        const { id } = await startTrial(env, actor.reader, body, now);
        return { started: true, items, costInCents: cents, preview: previewOf(env, id) };
    },
});
