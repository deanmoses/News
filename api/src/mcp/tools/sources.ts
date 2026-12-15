import { FEED_URL, FILLED, SOURCE_CADENCE, SOURCE_KIND, type Source } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { userAgent } from '../../pipeline/http';
import { feedsOf } from '../../settings/feeds';
import { addSource, setFollowing } from '../../settings/sources';
import { tool } from '../tool';

/** What a tool says of a feed, before where the person stands on it. */
function described({ name, feedUrl, kind, cadence }: Source): Pick<Source, 'feedUrl' | 'kind' | 'cadence'> & {
    source: string;
} {
    return { source: name, feedUrl, kind, cadence };
}

/** What a tool that changed the person's side of a feed answers: the feed as they now have it. */
function changed(feed: Source): ReturnType<typeof described> & { following: boolean; stoppedBecause: string | null } {
    return { ...described(feed), following: feed.active, stoppedBecause: feed.inactiveReason };
}

export const listSources = tool({
    name: 'list_sources',
    title: 'List the sources',
    description:
        'Every feed the news knows, in three lists: those the person follows; those they stopped or turned down, with their reason; and those only other readers have added, which they could follow. Use it when asked what they follow, and always before suggesting or adding a source: never suggest one they turned down, and learn from the reasons what they do not want. A source with several feeds, such as the sections of a magazine, is listed once for each.',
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
        const others = feeds.filter(({ active }) => !active);
        return {
            following: feeds.filter(({ active }) => active).map((feed) => described(feed)),
            stopped: others
                .filter(({ inactiveReason }) => inactiveReason !== null)
                .map((feed) => ({ ...described(feed), because: feed.inactiveReason })),
            notFollowed: others.filter(({ inactiveReason }) => inactiveReason === null).map((feed) => described(feed)),
        };
    },
});

export const addNewSource = tool({
    name: 'add_source',
    title: 'Add a source',
    description:
        "Adds a feed the news does not know yet and has the person follow it, from the next daily run on. The feed is asked for once, and refused if what answers is not an RSS or Atom feed: give the feed's own address, not the site's, and never look for a way around a site that refuses. With following false it is not asked for or followed, only kept as one the person considered and turned down, so that it is not suggested again. Call list_sources first. Tell the person the name, kind and cadence you mean to give it, since every reader shares those. A feed another reader already added keeps the ones it has, as the answer shows. For a feed the person follows or stopped before, use set_source_following.",
    access: 'full',
    asksOutside: true,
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
        following: valibot.pipe(
            valibot.boolean(),
            valibot.description('True to follow it, false to record that the person turned it down.'),
        ),
        why: valibot.pipe(
            FILLED,
            valibot.description("The person's reason, in their own words. It is kept with the source. Ask if unsaid."),
        ),
    }),
    run: async ({ source, following, why, ...feed }, { env, actor }) =>
        changed(
            await addSource(
                orm(env.DB),
                actor,
                { ...feed, name: source, ...(following ? { why } : { inactiveReason: why }) },
                userAgent(env.SITE_ORIGIN),
            ),
        ),
});

export const followSource = tool({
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
        changed(await setFollowing(orm(env.DB), actor, { name: source, following, why, feedUrl })),
});
