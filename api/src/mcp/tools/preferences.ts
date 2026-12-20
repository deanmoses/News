import { type Compared, type Settings, TRIAL_BODY } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { Refused } from '../../settings/changes';
import { readSettings } from '../../settings/read';
import { type ProposalChanges, changesOf } from '../../trial/proposal';
import { readTrial, startTrial, trialCost, waitingTrial } from '../../trial/trial';
import { tool } from '../tool';

/** How many items get_trial names of each of its four lists, and of one when asked for that list alone. */
const NAMED = 15;
const NAMED_OF_ONE = 40;
/** How many of the scoring's problems it names. */
const PROBLEMS = 10;

/** The lists of what a trial changes, by what get_trial calls each: the trial's page has them under the same names. */
const LISTS = {
    nowLeftOut: 'nowLeftOut',
    noLongerLeftOut: 'noLongerLeftOut',
    mostMovedUp: 'movedUp',
    mostMovedDown: 'movedDown',
} as const;

/** The trial's own page, where the person sees what it would change, and accepts or rejects it. */
function pageOf(env: Env, id: number): string {
    return `${env.SITE_ORIGIN}/trial/${String(id)}`;
}

/** The first items of a list of what a trial changes, with how many there are. */
function named(items: readonly Compared[]): { count: number; items: object[] } {
    const brief = ({ score, category }: Compared['now']): object => ({ score, category });
    return {
        count: items.length,
        items: items
            .slice(0, NAMED)
            .map(({ title, source, now, trial }) => ({ title, source, now: brief(now), trial: brief(trial) })),
    };
}

interface PreferencesAnswer extends Omit<Settings, 'sources'> {
    trialCostInCents: number;
    waitingTrial: { note: string | null; startedAt: string; page: string } | null;
}

export const getPreferences = tool({
    name: 'get_preferences',
    title: 'Look up your preferences',
    description:
        'What the news is told about the person to rank by: the text about them, then their likes and what they want left out, each list in its order. Use it when asked what they have said they like or do not, with find_stories when asked why something is shown or hidden, and always before changing any of it. When they know what they want, save_like, save_dislike, remove_like_or_dislike and save_about make the change; when they want to see first what it would do, try_preferences tries it. trialCostInCents is what trying a change would cost now. waitingTrial is one that is ready and that they have not yet accepted or rejected, which trying another would remove; its page is where they do either.',
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }): Promise<PreferencesAnswer> => {
        const database = orm(env.DB);
        const now = new Date();
        const [live, { cents }, waiting] = await Promise.all([
            readSettings(database, actor.username),
            trialCost(database, actor.username, now),
            waitingTrial(database, actor.username, now),
        ]);
        return {
            about: live.about,
            likes: live.likes,
            dislikes: live.dislikes,
            trialCostInCents: cents,
            waitingTrial:
                waiting === null
                    ? null
                    : { note: waiting.note, startedAt: waiting.startedAt, page: pageOf(env, waiting.id) },
        };
    },
});

export const getTrial = tool({
    name: 'get_trial',
    title: 'See how a trial turned out',
    description:
        "How the person's trial of a change to their preferences stands: scoring, ready or failed, with the address of its page, which says the same to them, shows the result by itself once ready, and is where they accept or reject it. Once ready it answers what the trial would change in the four lists that page shows, under the same names: nowLeftOut, stories in their news that a dislike would now leave out, which trial.category names; noLongerLeftOut, stories a dislike leaves out now, which now.category names, that would be in their news; and mostMovedUp and mostMovedDown, the ten of the rest whose scores moved furthest each way, at least ten points. Each story has its score now and under the trial. It names the first of each list with how many there are: give a list to have more of that one, with the reason for each score. Stories shift whenever anything is scored again, so some of every list is chance and not the change's doing, and a smaller move is in no list for that reason; madeTheCut says how many stories are in their news now and how many would be. Speak of the lists by the page's headings, Now Left Out, No Longer Left Out, Most Moved Up and Most Moved Down. Accepting is the person's to do on the page; no tool does it.",
    access: 'read',
    input: valibot.strictObject({
        group: valibot.optional(
            valibot.pipe(
                valibot.picklist(['nowLeftOut', 'noLongerLeftOut', 'mostMovedUp', 'mostMovedDown']),
                valibot.description(
                    'The one list to have more of. Leave it out for how the trial stands and the first of each.',
                ),
            ),
        ),
        after: valibot.optional(
            valibot.pipe(
                valibot.number(),
                valibot.integer(),
                valibot.minValue(0),
                valibot.description('How many of the list to pass over, to read on from an earlier answer.'),
            ),
            0,
        ),
    }),
    run: async ({ group, after }, { env, actor }) => {
        const trial = await readTrial(orm(env.DB), actor.username, new Date());
        if (trial === null) {
            throw new Refused(404, 'There is no trial. try_preferences starts one.');
        }
        const { id, state, startedAt, note, error, scored, unscored, stopped, comparison } = trial;
        if (group !== undefined) {
            if (comparison === null) {
                throw new Refused(409, `The trial is not ready: it is ${state}`);
            }
            const items = comparison[LISTS[group]];
            return {
                group,
                count: items.length,
                items: items
                    .slice(after, after + NAMED_OF_ONE)
                    .map(({ title, source, now, trial: under }) => ({ title, source, now, trial: under })),
            };
        }
        return {
            state,
            startedAt,
            note,
            error,
            scored,
            unscored,
            problems: stopped.slice(0, PROBLEMS),
            page: pageOf(env, id),
            madeTheCut: comparison?.madeCut ?? null,
            nowLeftOut: comparison === null ? null : named(comparison.nowLeftOut),
            noLongerLeftOut: comparison === null ? null : named(comparison.noLongerLeftOut),
            mostMovedUp: comparison === null ? null : named(comparison.movedUp),
            mostMovedDown: comparison === null ? null : named(comparison.movedDown),
        };
    },
});

interface StartedAnswer {
    changes: ProposalChanges;
    items: number;
    costInCents: number;
    page: string;
}

export const tryPreferences = tool({
    name: 'try_preferences',
    title: 'Try a change to your preferences',
    description:
        'Tries a change to what the news is told about the person, without making it, for when they are unsure of it or it could change much; one they are sure of is made with save_like and the tools beside it, at no cost. In a trial everything they could still be shown is scored under the change. This answers the address of its page: give it to the person, since the page says how the scoring is going, shows what the trial would change by itself once it is done, and is where they accept or reject it. It costs money. Call get_preferences first, which says how much as trialCostInCents: tell the person the change and the cost, and call this only once they agree to both. A list given is the whole list as it would be, in its order: keep the id of each row that stays, leave the id out of a new one, and leave a row out to remove it. A row that stays keeps what it has of any field left out. A list not given stays as it is. It answers what the change would add, remove, change and reorder: tell the person, and if that is not what was meant, say so before they accept. They have one trial at a time. When get_preferences says one is waiting, ask whether to lose it. Scoring takes up to a quarter of an hour; get_trial says when it is ready.',
    access: 'full',
    input: valibot.strictObject({
        ...TRIAL_BODY.entries,
        agreedCents: valibot.pipe(
            valibot.number(),
            valibot.description('The cost in US cents the person agreed to. It is refused if it would now cost more.'),
        ),
        replacesWaiting: valibot.optional(
            valibot.pipe(
                valibot.boolean(),
                valibot.description(
                    'True only once the person has agreed to lose a trial that is ready and not yet accepted or rejected. Without it nothing starts while there is one.',
                ),
            ),
            false,
        ),
    }),
    run: async ({ agreedCents, replacesWaiting, ...body }, { env, actor }): Promise<StartedAnswer> => {
        const database = orm(env.DB);
        const now = new Date();
        const [{ items, cents }, live] = await Promise.all([
            trialCost(database, actor.username, now),
            readSettings(database, actor.username),
        ]);
        if (agreedCents < cents) {
            throw new Refused(409, `It would cost ${String(cents)} cents. Ask the person whether to go ahead at that.`);
        }
        const { id, proposal } = await startTrial(env, actor.username, body, { now, replacesWaiting });
        return { changes: changesOf(live, proposal), items, costInCents: cents, page: pageOf(env, id) };
    },
});
