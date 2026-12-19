import { DAY, FILLED, ITEM_STATE, PLACE } from '@news/shared';
import * as valibot from 'valibot';
import { type Orm, orm } from '../../db';
import { CUT } from '../../pipeline/cut';
import { parsedCursor } from '../../reading-view/closed';
import { TALLY_BY, closedStories, openedStories, tally } from '../../reading-view/record';
import { Refused } from '../../settings/changes';
import { sourceNamed } from '../../settings/named';
import { tool } from '../tool';

/** The place to go on from that `before` names. */
function placeOf(before: string | undefined): ReturnType<typeof parsedCursor> {
    const place = before === undefined ? undefined : parsedCursor(before);
    if (before !== undefined && place === undefined) {
        throw new Refused(400, 'Give before as the next of an earlier answer, unchanged');
    }
    return place;
}

const BEFORE = valibot.optional(
    valibot.pipe(valibot.string(), valibot.description('The next of an earlier answer, for the stories after it.')),
);

const SOURCE = valibot.optional(
    valibot.pipe(FILLED, valibot.description('Only this source, by its name as list_sources gives it.')),
);

/** A day that may be left out, described to the model as `what`. */
function day(what: string) {
    return valibot.optional(valibot.pipe(DAY, valibot.description(`${what}, as 2001-06-15.`)));
}

/** The id of the source a person named, if they named one. */
async function sourceIdOf(database: Orm, username: string, name: string | undefined): Promise<number | undefined> {
    return name === undefined ? undefined : (await sourceNamed(database, username, { name })).id;
}

export const tallyStories = tool({
    name: 'tally_stories',
    title: 'Count stories by source, like, dislike, subject, form, author or category',
    description: `Counts the person's own stories and what became of them, by the source that brought them, the like or the dislike they matched, their subject, their form, which is the kind of piece, their author, or the category their feed files them under. For each: collected; madeCut and leftOut, by a score of ${String(CUT)} alone, so one that has aged out since made the cut, and one shown only because someone they follow read it was left out; read and skipped, as the person closed them; readFromLeftOut, those closed as read from the list of what was left out; readBelowCut, those closed as read that score below the cut now, which is all there is to go by for closes from before places were kept; neverClosed, those that made the cut and were not closed, which includes what is still new; opened; and openedNeverClosed. Use it when asked which sources are worth following, which bring much and show little, what a like or dislike catches, which authors or categories of a source they take to, or what kinds of story the person opens or closes which way; then list_closed_stories or list_opened_stories for the stories themselves. A story that matched several likes, or has several authors or categories, is counted under each. Authors and categories are what each feed says, kept since 18 December 2026: authors for articles only, and sometimes split wrongly at a comma or an and; categories in the feed's own words, so they are counted only within one source, which must be given. Only the hundred names with the most stories are answered, and moreRows says how many more there are. matchedNone is the stories that matched no like, or no dislike, or whose feed names no author, or no category. notKnown is those from before what is counted by was kept, or that it is not kept for: say them apart, never as matching nothing. Stories that came only because someone they follow read them are under no source. Several stories that repeat one another are closed as one, and counted as closed once.`,
    access: 'read',
    input: valibot.strictObject({
        by: valibot.pipe(TALLY_BY, valibot.description('What to count by.')),
        source: SOURCE,
        since: day('Only stories collected on this day or later'),
        until: day('Only stories collected on this day or earlier'),
    }),
    run: async ({ by, source, since, until }, { env, actor }) => {
        const database = orm(env.DB);
        const sourceId = await sourceIdOf(database, actor.username, source);
        return tally(database, actor.username, { by, sourceId, since, until });
    },
});

export const listClosedStories = tool({
    name: 'list_closed_stories',
    title: 'List the stories closed',
    description: `The stories the person closed, the latest closed first, each with its source, how and when it was closed and from where, whether they opened it, its score, its subject and form, the line the scoring gave on what it is about, the likes and dislikes it matched, its authors and categories and an episode's minutes where its feed says, and leftOutAs when it scores below ${String(CUT)}. Use it when asked what they have read or skipped, and to look for what a change to their preferences should be: closed as skipped and matching nothing, a dislike may be missing; closed as skipped and matching a like, that like may be too broad; closed as read from left out, or below the cut, a dislike may leave out too much. A story with neither likes nor dislikes was scored before matches were kept. It answers fifty at a time, and next is what to give as before for the fifty after.`,
    access: 'read',
    input: valibot.strictObject({
        closedAs: valibot.optional(valibot.pipe(ITEM_STATE, valibot.description('Only those closed this way.'))),
        source: SOURCE,
        since: day('Only stories closed on this day or later'),
        until: day('Only stories closed on this day or earlier'),
        like: valibot.optional(
            valibot.pipe(FILLED, valibot.description('Only those that matched the like of this name.')),
        ),
        dislike: valibot.optional(
            valibot.pipe(FILLED, valibot.description('Only those that matched the dislike of this name.')),
        ),
        author: valibot.optional(valibot.pipe(FILLED, valibot.description('Only those by this author.'))),
        matchedNothing: valibot.optional(
            valibot.pipe(
                valibot.boolean(),
                valibot.description('True for only those that matched no like or dislike.'),
            ),
        ),
        belowCut: valibot.optional(
            valibot.pipe(
                valibot.boolean(),
                valibot.description(`True for only those that score below ${String(CUT)} now.`),
            ),
        ),
        closedFrom: valibot.optional(
            valibot.pipe(
                valibot.picklist(PLACE.options.filter((place) => place !== 'closed')),
                valibot.description(
                    'Only those closed from here, which leaves out every close whose place was not kept.',
                ),
            ),
        ),
        before: BEFORE,
    }),
    run: async ({ source, before, ...asked }, { env, actor }) => {
        const database = orm(env.DB);
        const place = placeOf(before);
        const sourceId = await sourceIdOf(database, actor.username, source);
        return closedStories(database, actor.username, { ...asked, sourceId, before: place });
    },
});

export const listOpenedStories = tool({
    name: 'list_opened_stories',
    title: 'List the stories opened',
    description: `The stories the person is known to have opened, the latest opened first, each with its source, when it was last opened and from where it was first, how it was closed if it was, its score, its subject and form, the line the scoring gave on what it is about, the likes and dislikes it matched, and its authors and categories and an episode's minutes where its feed says. Use it when asked what they have opened, what they open and never close, or what they open from the list of what was left out. It answers fifty at a time, and next is what to give as before for the fifty after.`,
    access: 'read',
    input: valibot.strictObject({
        neverClosed: valibot.optional(
            valibot.pipe(valibot.boolean(), valibot.description('True for only those they have not closed.')),
        ),
        source: SOURCE,
        since: day('Only stories last opened on this day or later'),
        until: day('Only stories last opened on this day or earlier'),
        openedFrom: valibot.optional(valibot.pipe(PLACE, valibot.description('Only those first opened from here.'))),
        before: BEFORE,
    }),
    run: async ({ source, before, ...asked }, { env, actor }) => {
        const database = orm(env.DB);
        const place = placeOf(before);
        const sourceId = await sourceIdOf(database, actor.username, source);
        return openedStories(database, actor.username, { ...asked, sourceId, before: place });
    },
});
