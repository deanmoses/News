import * as valibot from 'valibot';
import { orm } from '../../db';
import { CUT } from '../../pipeline/cut';
import { explain, parsedQuery } from '../../reading-view/search';
import type { Standing } from '../../reading-view/standing';
import { Refused } from '../../settings/changes';
import { tool } from '../tool';

/** How many items it answers. */
const FOUND = 15;

/** Where an item stands, as the person would say it. */
const PLACES = {
    madeCut: 'made the cut',
    leftOut: 'left out',
    agedOut: 'aged out',
    read: 'closed as read',
    skipped: 'closed as not wanted',
} as const satisfies Record<Standing, string>;

export const findStories = tool({
    name: 'find_stories',
    title: 'Find stories and why they were shown or left out',
    description: `Finds collected articles, videos and podcast episodes by words in their title, summary or source's name, and says what became of each and why: whether it made the cut, was left out, aged out or was closed by the person; its score; the reason the scoring gave; and its kind, which is read for an article, watch for a video and listen for a podcast episode. Use it when asked why something was shown, ranked high or low, or left out, or whether something was collected, and before suggesting a change to their preferences because of a story. score is what it was given and fadedScore what is left of that with age: one aged out when that fell below ${String(CUT)}. leftOutAs is the kind of reason it was left out for, and repeats the better story it repeats. readBy names the people they follow who have read it: what one of them read lately makes the cut whatever its score, unless it matches a dislike, and is given every third place. The order of the reading view also spreads out subjects and sources, so it is not by score alone. One not found was never collected from a source they followed or read by someone they follow, is not scored yet, or is a podcast episode not found in Apple Podcasts; get_status and list_sources help tell which.`,
    access: 'read',
    input: valibot.strictObject({
        words: valibot.pipe(
            valibot.string(),
            valibot.description(
                'Up to six words, every one of which the story must hold. Give the two or three most telling words of a title rather than all of it, or the name of a source.',
            ),
        ),
    }),
    run: async ({ words }, { env, actor }) => {
        const asked = parsedQuery(words);
        if (asked === undefined) {
            throw new Refused(400, 'Give from 2 to 100 characters to look for');
        }
        const { items, more } = await explain(orm(env.DB), actor.username, asked, new Date(), FOUND);
        return {
            items: items.map(({ is, category, likes, dislikes, repeats, readBy, ...item }) => ({
                ...item,
                place: PLACES[is],
                ...(item.score < CUT && is !== 'madeCut' && { leftOutAs: category }),
                ...(likes !== null && { likes }),
                ...(dislikes !== null && { dislikes }),
                ...(repeats !== null && { repeats }),
                ...(readBy.length > 0 && { readBy }),
            })),
            more,
        };
    },
});
