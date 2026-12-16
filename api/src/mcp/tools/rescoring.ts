import { FILLED } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { affectedBy } from '../../pipeline/affected';
import { AlreadyRunning, startRun } from '../../pipeline/runs';
import { centsFor, countRescored } from '../../pipeline/scoring';
import { parsedQuery } from '../../reading-view/search';
import { Refused } from '../../settings/changes';
import { tool } from '../tool';

/** How many items find_affected_stories names, and so how many rescore_stories takes. */
const NAMED = 200;

export const findAffectedStories = tool({
    name: 'find_affected_stories',
    title: 'Find what a change to your preferences affects',
    description: `Finds the stories already collected that a change to a like or dislike may bear on, so that only those are scored again, and says what that would cost as costInCents. Nothing is changed. Use it after saving or removing one. Only stories the person could still be shown are listed, up to ${String(NAMED)}, the best scored first. Look over the titles: leave out of rescore_stories any that plainly have nothing to do with the change. A story that uses none of the words is missed, and keeps the score it has until it ages out. A change to the text about the person bears on everything, and is what try_preferences is for, or check_now with everythingAgain once it is saved.`,
    access: 'read',
    input: valibot.strictObject({
        matched: valibot.optional(
            valibot.pipe(
                valibot.array(FILLED),
                valibot.maxLength(10),
                valibot.description(
                    'The names of the likes and dislikes that were changed or removed, as they were before: finds what matched them when it was scored.',
                ),
            ),
            [],
        ),
        searches: valibot.optional(
            valibot.pipe(
                valibot.array(FILLED),
                valibot.maxLength(12),
                valibot.description(
                    'Searches for what the new wording is about, each one or two words that must both be in the title, summary or source. A story that any search finds is listed, so give each name or subject a search of its own.',
                ),
            ),
            [],
        ),
    }),
    run: async ({ matched, searches }, { env, actor }) => {
        const asked = searches.map((search) => {
            const words = parsedQuery(search);
            if (words === undefined) {
                throw new Refused(400, `"${search}" is not from 2 to 100 characters`);
            }
            return words;
        });
        const change = { searches: asked, matched };
        const { items, count } = await affectedBy(orm(env.DB), actor.username, change, new Date(), NAMED);
        return { count, costInCents: centsFor(items.length), items };
    },
});

export const rescoreStories = tool({
    name: 'rescore_stories',
    title: 'Score stories again',
    description:
        'Scores the stories given again by the preferences as they now are, so that a change to a like or dislike shows in what is already collected. It costs money: call find_affected_stories first, which says how much as costInCents, and call this only once the person agrees to it. It starts a run of their own, which also collects anything new from the sources they follow. It takes a few minutes: get_status says when it has finished, and find_stories what a story is scored then. Scores move a little whenever anything is scored again.',
    access: 'full',
    input: valibot.strictObject({
        ids: valibot.pipe(
            valibot.array(FILLED),
            valibot.minLength(1),
            valibot.maxLength(NAMED),
            valibot.description('The ids of the stories, from find_affected_stories.'),
        ),
        agreedCents: valibot.pipe(
            valibot.number(),
            valibot.description('The cost in US cents the person agreed to. It is refused if it would cost more.'),
        ),
    }),
    run: async ({ ids, agreedCents }, { env, actor }) => {
        const items = [...new Set(ids)];
        const cents = centsFor(items.length);
        if (agreedCents < cents) {
            throw new Refused(409, `It would cost ${String(cents)} cents. Ask the person whether to go ahead at that.`);
        }
        if ((await countRescored(orm(env.DB), { username: actor.username, items }, new Date())) !== items.length) {
            throw new Refused(400, 'Not every id is a story. Take them from find_affected_stories.');
        }
        try {
            await startRun(env, actor.username, { startedBy: 'user' }, { rescore: { items } });
        } catch (error) {
            if (error instanceof AlreadyRunning) {
                throw new Refused(409, `${error.message}. Try again in a few minutes.`);
            }
            throw error;
        }
        return { items: items.length, costInCents: cents };
    },
});
