import { FEED_URL, FILLED, SOURCE_CADENCE, SOURCE_KIND, type Source, type SourceStance } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { userAgent } from '../../pipeline/http';
import { feedsOf, standingOn } from '../../settings/feeds';
import * as operations from '../../settings/sources';
import { tool } from '../tool';

/** What a tool says of a feed, before where the person stands on it. */
function described({ name, feedUrl, kind, cadence }: Source): Pick<Source, 'feedUrl' | 'kind' | 'cadence'> & {
    source: string;
} {
    return { source: name, feedUrl, kind, cadence };
}

/** What the person calls each stance. */
const STANCE_WORDS = {
    normal: 'normal',
    favourite: 'favorite',
    exempt: 'always shown',
} as const satisfies Record<SourceStance, string>;

/** Each stance by what the person calls it. */
const STORED_STANCE = {
    normal: 'normal',
    favorite: 'favourite',
    'always shown': 'exempt',
} as const satisfies Record<(typeof STANCE_WORDS)[SourceStance], SourceStance>;

/** The person's stance on a feed, with their note on it if it has one; nothing for a normal one. */
function stanceOn({ stance, stanceNote }: Source): { stance?: string; stanceNote?: string } {
    return stance === 'normal' ? {} : { stance: STANCE_WORDS[stance], ...(stanceNote === null ? {} : { stanceNote }) };
}

/** What a tool that changed the person's side of a feed answers: the feed as they now have it. */
function changed(feed: Source): ReturnType<typeof described> & { following: boolean; stoppedBecause: string | null } {
    return { ...described(feed), following: feed.active, stoppedBecause: feed.inactiveReason };
}

export const listSources = tool({
    name: 'list_sources',
    title: 'List the sources',
    description:
        'Every feed the news knows, in three lists: those the person follows; those they stopped or turned down, with their reason; and those only other readers have added, which they could follow. Use it when asked what they follow, and always before suggesting or adding a source: never suggest one they turned down, and learn from the reasons what they do not want. A source with several feeds, such as the sections of a magazine, is listed once for each. One they follow that is a favorite or always shown says so as its stance, with their note on why if there is one; any other is normal.',
    access: 'read',
    input: valibot.strictObject({
        matching: valibot.optional(
            valibot.pipe(
                FILLED,
                valibot.description(
                    'Only the feeds with this in their name or address, in any capitals. Leave it out for all of them.',
                ),
            ),
        ),
    }),
    run: async ({ matching = '' }, { env, actor }) => {
        const asked = matching.toLowerCase();
        const feeds = (await feedsOf(orm(env.DB), actor.reader)).filter(({ name, feedUrl }) =>
            [name, feedUrl].some((text) => text.toLowerCase().includes(asked)),
        );
        const standing = (wanted: ReturnType<typeof standingOn>): Source[] =>
            feeds.filter((feed) => standingOn(feed) === wanted);
        return {
            following: standing('followed').map((feed) => ({ ...described(feed), ...stanceOn(feed) })),
            stopped: standing('stopped').map((feed) => ({ ...described(feed), because: feed.inactiveReason })),
            notFollowed: standing('not followed').map((feed) => described(feed)),
        };
    },
});

export const addSource = tool({
    name: 'add_source',
    title: 'Add a source',
    description:
        "Adds a feed the news does not know yet and has the person follow it, from the next daily run on. The feed is asked for once, and refused if what answers is not an RSS or Atom feed: give the feed's own address, not the site's, and never look for a way around a site that refuses. Call list_sources first. Tell the person the name, kind and cadence you mean to give it, since every reader shares those. A feed another reader already added keeps the ones it has, as the answer shows. For a feed the person follows or stopped before, use set_source_following; for one they do not want, turn_down_source.",
    access: 'full',
    asksOutside: true,
    onlyAdds: true,
    input: valibot.strictObject({
        source: valibot.pipe(
            FILLED,
            valibot.description(
                'The name to show beside its items. Feeds given one name, such as the sections of a magazine, are shown and ranked as one source.',
            ),
        ),
        feedUrl: valibot.pipe(
            FEED_URL,
            valibot.description(
                'The address of the feed itself. It can never be changed, so a feed that moves is added again.',
            ),
        ),
        kind: valibot.pipe(
            SOURCE_KIND,
            valibot.description('read for articles, watch for videos, listen for a podcast.'),
        ),
        cadence: valibot.pipe(
            SOURCE_CADENCE,
            valibot.description(
                'How often it publishes, which sets how long its items stay near the top. When in doubt, and for writing that does not date, choose the slower.',
            ),
        ),
        why: valibot.pipe(
            FILLED,
            valibot.description("The person's reason, in their own words. It is kept with the source. Ask if unsaid."),
        ),
    }),
    run: async ({ source, ...feed }, { env, actor }) =>
        changed(await operations.addSource(orm(env.DB), actor, { ...feed, name: source }, userAgent(env.SITE_ORIGIN))),
});

export const turnDownSource = tool({
    name: 'turn_down_source',
    title: 'Turn down a source',
    description:
        'Records that the person considered a feed the news does not know yet and does not want it, so that it is not suggested again. Nothing is followed, and the site is not asked for anything. Use it when they say no to a source you suggested. To stop one they follow, or turn down one that list_sources already lists, use set_source_following.',
    access: 'full',
    onlyAdds: true,
    input: valibot.strictObject({
        source: valibot.pipe(FILLED, valibot.description('The name of the source.')),
        feedUrl: valibot.pipe(
            FEED_URL,
            valibot.description("The address of its feed or, when it has none that works, of the site's own page."),
        ),
        kind: valibot.pipe(
            SOURCE_KIND,
            valibot.description('read for articles, watch for videos, listen for a podcast.'),
        ),
        cadence: valibot.optional(
            valibot.pipe(
                SOURCE_CADENCE,
                valibot.description('How often it publishes, if you know, for anyone who comes to follow it.'),
            ),
            'weekly',
        ),
        why: valibot.pipe(
            FILLED,
            valibot.description("The person's reason, in their own words. It is kept with the source. Ask if unsaid."),
        ),
    }),
    run: async ({ source, why, ...feed }, { env, actor }) =>
        changed(
            await operations.addSource(
                orm(env.DB),
                actor,
                { ...feed, name: source, inactiveReason: why },
                userAgent(env.SITE_ORIGIN),
            ),
        ),
});

export const setSourceFollowing = tool({
    name: 'set_source_following',
    title: 'Follow a source or stop following it',
    description:
        'Stops the person following one feed of a source, so that nothing new comes to them from it, or has them follow one: one they stopped, or one another reader added. Stopping one they never followed records that they turned it down. Only their own following changes. Items already collected stay, and either can be undone by doing the other. Most sources have one feed, and the name is enough. Some have several, such as the sections of a magazine: without feedUrl those are listed and nothing changes, so ask the person which they mean, unless they have said, and call this once for each. Takes the name of a source that is already known; add_source adds a new one.',
    access: 'full',
    input: valibot.strictObject({
        source: valibot.pipe(FILLED, valibot.description('The name of the source, as the reading view shows it.')),
        following: valibot.pipe(valibot.boolean(), valibot.description('True to follow it, false to stop.')),
        why: valibot.pipe(
            FILLED,
            valibot.description(
                "The person's reason, in their own words. It is kept with their following of it. Ask if unsaid.",
            ),
        ),
        feedUrl: valibot.optional(
            valibot.pipe(
                FEED_URL,
                valibot.description('The address of the feed meant, for a source that has several.'),
            ),
        ),
    }),
    run: async ({ source, following, why, feedUrl }, { env, actor }) =>
        changed(await operations.setFollowing(orm(env.DB), actor, { name: source, following, why, feedUrl })),
});

export const setSourceStance = tool({
    name: 'set_source_stance',
    title: 'Make a source a favorite or always shown',
    description:
        "Makes a source the person follows a favorite or always shown, or puts it back to normal. A favorite gets the benefit of the doubt when its items are scored, but what they dislike is still left out. Everything from an always shown source is shown, even what they would otherwise have left out, so when it is not clear which they mean, ask. A source is one or the other, never both. It applies to every feed they have of the source at once, such as all the sections of a magazine, and only for them: other readers' are untouched. It bears only on items scored after it, from the next daily run on: those already collected keep the scores they have, so tell the person not to expect a change today. Setting another stance undoes it. list_sources says what each source is now.",
    access: 'full',
    input: valibot.strictObject({
        source: valibot.pipe(FILLED, valibot.description('The name of the source, as the reading view shows it.')),
        stance: valibot.pipe(
            valibot.picklist(['favorite', 'always shown', 'normal']),
            valibot.description('What the source is to be for the person. normal takes away either of the others.'),
        ),
        why: valibot.pipe(
            FILLED,
            valibot.description(
                "The person's reason, in their own words. It is kept as their note on the source, in place of any it had; normal keeps none. Ask if unsaid.",
            ),
        ),
    }),
    run: async ({ source, stance, why }, { env, actor }) => {
        const feeds = await operations.setStanceByName(orm(env.DB), actor, {
            name: source,
            stance: STORED_STANCE[stance],
            why,
        });
        return { stance, feeds: feeds.map((feed) => ({ ...described(feed), ...stanceOn(feed) })) };
    },
});
