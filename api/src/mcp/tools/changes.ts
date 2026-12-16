import { ABOUT, ADD_DISLIKE_BODY, ADD_LIKE_BODY, DISLIKE_GIVEN, FILLED, ID, LIKE_GIVEN } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { setAbout } from '../../settings/about';
import { Refused } from '../../settings/changes';
import { DISLIKES, LIKES, removeRow, saveRow } from '../../settings/lists';
import { readSettings } from '../../settings/read';
import { tool } from '../tool';

// Changing a preference outright. Trying a change first is in preferences.ts.

/** What every one of these tells the model to do before and after. */
const FIRST =
    'Call get_preferences first. Show the person the exact wording you would save, keeping their own words, and call this only once they agree to it. If get_preferences says a trial is waiting, tell them that it can no longer be accepted after this.';
const AFTER =
    'It costs nothing and bears on what is collected from then on. Items already collected keep their scores until they are scored again: find_affected_items says which those are and what it would cost.';

const WHY = valibot.pipe(
    FILLED,
    valibot.description("The person's reason, in their own words. It is kept in the record of the change."),
);

export const saveLike = tool({
    name: 'save_like',
    title: 'Save a like',
    description: `Adds something the person likes to read about, or changes one they have, at once and without a trial. Use it when they know what they want; try_preferences is for seeing what a change would do before it is made. ${FIRST} With an id it changes that like, and a field left out stays as it is; without one it adds a like. To make one of two, change one and remove the other with remove_like_or_dislike. ${AFTER}`,
    access: 'full',
    input: valibot.strictObject({
        ...LIKE_GIVEN.entries,
        above: valibot.optional(
            valibot.pipe(
                ID,
                valibot.description(
                    'The id of the like to put it just above: the most liked are first. Left out, one that is there stays where it is and a new one goes last.',
                ),
            ),
        ),
        why: WHY,
    }),
    run: async ({ id, above, why, ...fields }, { env, actor }) => {
        const row = id === undefined ? { fields: valibot.parse(ADD_LIKE_BODY, fields) } : { id, fields };
        return saveRow(LIKES, orm(env.DB), actor, row, { above, why });
    },
});

export const saveDislike = tool({
    name: 'save_dislike',
    title: 'Save a dislike',
    description: `Adds a kind of coverage the person wants left out, or changes one they have, at once and without a trial. Use it when they know what they want; try_preferences is for seeing what a change would do before it is made, and is worth suggesting for a dislike that could leave out things they want. ${FIRST} With an id it changes that dislike, and a field left out stays as it is; without one it adds a dislike. ${AFTER}`,
    access: 'full',
    input: valibot.strictObject({
        ...DISLIKE_GIVEN.entries,
        above: valibot.optional(
            valibot.pipe(
                ID,
                valibot.description(
                    'The id of the dislike to put it just above: the most disliked are last. Left out, one that is there stays where it is and a new one goes last.',
                ),
            ),
        ),
        why: WHY,
    }),
    run: async ({ id, above, why, ...fields }, { env, actor }) => {
        const row = id === undefined ? { fields: valibot.parse(ADD_DISLIKE_BODY, fields) } : { id, fields };
        return saveRow(DISLIKES, orm(env.DB), actor, row, { above, why });
    },
});

export const removeLikeOrDislike = tool({
    name: 'remove_like_or_dislike',
    title: 'Remove a like or a dislike',
    description: `Takes away one of the person's likes or dislikes, at once and without a trial. Call get_preferences first, name the one you mean, and call this only once they agree. It answers what was removed, which can be saved again. ${AFTER}`,
    access: 'full',
    input: valibot.strictObject({
        list: valibot.pipe(valibot.picklist(['likes', 'dislikes']), valibot.description('Which list it is in.')),
        id: valibot.pipe(ID, valibot.description('Its id, from get_preferences.')),
        why: WHY,
    }),
    run: async ({ list, id, why }, { env, actor }) => {
        const database = orm(env.DB);
        const live = await readSettings(database, actor.username);
        const removed = live[list].find((row) => row.id === id);
        if (removed === undefined) {
            throw new Refused(404, `None of their ${list} has the id ${String(id)}`);
        }
        await (list === 'likes'
            ? removeRow(LIKES, database, actor, id, why)
            : removeRow(DISLIKES, database, actor, id, why));
        return { removed };
    },
});

export const saveAbout = tool({
    name: 'save_about',
    title: 'Save the text about you',
    description: `Replaces the text about who the person is and how they read, at once and without a trial. ${FIRST} Give the whole text as it would be, and change no word that they did not ask to have changed. It bears on how everything is judged, so for more than a small change suggest try_preferences instead, which also scores again what is already collected. It costs nothing, and items already collected keep their scores.`,
    access: 'full',
    input: valibot.strictObject({
        about: valibot.pipe(
            ABOUT,
            valibot.description('The whole text, in plain English; null to take the text away.'),
        ),
        why: WHY,
    }),
    run: async ({ about, why }, { env, actor }) => setAbout(orm(env.DB), actor, about, why),
});
