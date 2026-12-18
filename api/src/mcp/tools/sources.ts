import {
    FEED_URL,
    FILLED,
    SOURCE_CADENCE,
    SOURCE_DESCRIPTION,
    SOURCE_KIND,
    SOURCE_PRIORITY,
    type Source,
    titleOf,
} from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { userAgent } from '../../pipeline/http';
import { bringIn } from '../../pipeline/runs';
import { followers, listed } from '../../settings/all-sources';
import { feedsOf, standingOn } from '../../settings/feeds';
import { sourceNamed } from '../../settings/named';
import * as operations from '../../settings/sources';
import { tool } from '../tool';

/** What a tool says of a feed, before where the person stands on it. */
function described({ name, section, feedUrl, kind, cadence, description }: Source): Pick<
    Source,
    'feedUrl' | 'kind' | 'cadence'
> & {
    source: string;
    description?: string;
} {
    return {
        source: titleOf({ name, section }),
        ...(description === null ? {} : { description }),
        feedUrl,
        kind,
        cadence,
    };
}

/** How a source is to be described, for the tools that take it. */
const DESCRIBED = valibot.pipe(
    SOURCE_DESCRIPTION,
    valibot.description(
        'What the source is, for someone who has never heard of it: plain words, under 60 characters, no full stop, such as "Essays on philosophy, science and culture". Say what it covers, not how good it is, and leave out its name.',
    ),
);

/** The source a tool is to act on, as the person calls it. */
const NAMED = valibot.pipe(FILLED, valibot.description('The name of the source, as list_sources gives it.'));
const WHICH = valibot.optional(
    valibot.pipe(FEED_URL, valibot.description('The address of the feed meant, when the name alone does not tell.')),
);

/** Which part of a publication a new source is. */
const SECTION = valibot.optional(
    valibot.pipe(
        FILLED,
        valibot.description(
            'Which part of the publication the feed is, in its own word for it, such as Europe, Housing or Curated. Leave it out for a feed of everything it publishes. Give the publication the same name as its other feeds in list_sources have.',
        ),
    ),
);

/** The priority a feed has for the person; nothing for a normal one. */
function priorityOf({ priority }: Source): { priority?: string } {
    return priority === 'normal' ? {} : { priority };
}

/** What a tool that changed the person's side of a feed answers: the feed as they now have it. */
function changed(feed: Source): ReturnType<typeof described> & { following: boolean; stoppedBecause: string | null } {
    return { ...described(feed), following: feed.active, stoppedBecause: feed.inactiveReason };
}

export const listSources = tool({
    name: 'list_sources',
    title: 'List the sources',
    description:
        'Every feed the news knows, in three lists: those the person follows; those they stopped or turned down, with their reason; and those they have said nothing of, which they could follow too, whether or not anyone follows them yet. Each says who else here follows it, as followedBy. Use it when asked what they follow, and always before suggesting or adding a source: never suggest one they turned down, and learn from the reasons what they do not want. A publication with several feeds, such as the sections of a magazine, has one for each, called such as "The Daily: Europe", and each is a source of its own. One they follow that is a favorite or always shown says so as its priority; any other is normal.',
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
        const database = orm(env.DB);
        const [byFeed, offered] = await Promise.all([followers(database), listed(database)]);
        const feeds = (await feedsOf(database, actor.username)).filter((feed) =>
            [titleOf(feed), feed.feedUrl].some((text) => text.toLowerCase().includes(asked)),
        );
        const told = (feed: Source): ReturnType<typeof described> & { followedBy?: string[] } => {
            const others = (byFeed.get(feed.id) ?? []).filter((username) => username !== actor.username);
            return { ...described(feed), ...(others.length === 0 ? {} : { followedBy: others }) };
        };
        const standing = (wanted: ReturnType<typeof standingOn>): Source[] =>
            feeds.filter((feed) => standingOn(feed) === wanted);
        return {
            following: standing('followed').map((feed) => ({ ...told(feed), ...priorityOf(feed) })),
            stopped: standing('stopped').map((feed) => ({ ...told(feed), because: feed.inactiveReason })),
            // Only what is known to be a feed and is not dead: listed() says why.
            notFollowed: standing('not followed')
                .filter(({ id }) => offered.has(id))
                .map((feed) => told(feed)),
        };
    },
});

export const addSource = tool({
    name: 'add_source',
    title: 'Add a source',
    description:
        "Adds a feed the news does not know yet and has the person follow it. Only when they ask for one to be added without following it, as for other users to find, set following to false: never ask them which, since someone who asks for a source wants to follow it. Its latest stories are scored for them at once, at most 12 of them for a fraction of a cent, which takes a minute or so: there is no need for check_now. The feed is asked for once, and refused if what answers is not an RSS or Atom feed: give the feed's own address, not the site's, and never look for a way around a site that refuses. Never add a private feed, such as one made for a paying subscriber or one whose address holds a login or a secret, since every user can see the address: the plain cases are refused, but not all can be told, so when one looks paid or personal, ask the person first. Call list_sources first. Tell the person the name, section, kind, cadence and description you mean to give it, since every user shares those. A feed another user already added keeps the ones it has, as the answer shows. For a feed the person follows or stopped before, use set_source_following; for one that is known but has moved to another address, change_source_address; for one they do not want, turn_down_source.",
    access: 'full',
    asksOutside: true,
    onlyAdds: true,
    input: valibot.strictObject({
        source: valibot.pipe(
            FILLED,
            valibot.description(
                "The publication's name, as it calls itself, to show beside its stories. Leave out which part of it the feed is: that is the section.",
            ),
        ),
        section: SECTION,
        feedUrl: valibot.pipe(FEED_URL, valibot.description('The address of the feed itself.')),
        kind: valibot.pipe(
            SOURCE_KIND,
            valibot.description('read for articles, watch for videos, listen for a podcast.'),
        ),
        cadence: valibot.pipe(
            SOURCE_CADENCE,
            valibot.description(
                'How often it publishes, which sets how long its stories stay near the top. When in doubt, and for writing that does not date, choose the slower.',
            ),
        ),
        description: DESCRIBED,
        following: valibot.optional(
            valibot.pipe(
                valibot.boolean(),
                valibot.description(
                    'Leave it out, and the person follows the source. False only when they asked for it to be added without following it: every user can then follow it from the list of sources, nothing of it is fetched or scored until someone does, and it costs nothing.',
                ),
            ),
        ),
        why: valibot.pipe(
            FILLED,
            valibot.description("The person's reason, in their own words. It is kept with the source. Ask if unsaid."),
        ),
    }),
    run: async ({ source, ...feed }, { env, actor }) => {
        const body = { ...feed, name: source };
        const added = await operations.addSource(orm(env.DB), actor, body, userAgent(env.SITE_ORIGIN));
        if (added.active) {
            await bringIn(env, actor.username);
        }
        return changed(added);
    },
});

export const describeSource = tool({
    name: 'describe_source',
    title: 'Describe a source',
    description:
        'Sets the line that says what a source is, which every user sees under its name in the list of all sources. Each section of a publication has its own. It changes nothing else. Use it when asked to, for a source without one or with one that is wrong, and tell the person the line first, since every user shares it.',
    access: 'full',
    input: valibot.strictObject({
        source: NAMED,
        kind: valibot.pipe(SOURCE_KIND, valibot.description('Its kind, as list_sources gives it.')),
        description: DESCRIBED,
    }),
    run: async ({ source, kind, description }, { env, actor }) => {
        const database = orm(env.DB);
        const { id } = await sourceNamed(database, actor.username, { name: source, kind });
        return described(await operations.describeSource(database, actor, id, description));
    },
});

export const changeSourceAddress = tool({
    name: 'change_source_address',
    title: 'Change the address of a source that moved',
    description:
        "Gives a source the address its feed has moved to, as when a site changes platform or a podcast changes host and the old address no longer answers. It stays the same source, for everyone who follows it: their following, its priority for each and its stories are kept. Use it when get_status says a source has trouble and the person or the publisher's own site says where the feed is now; a site that forwards the old address needs nothing. Give the same feed at its new address, never another section of the publication or another source. The address is asked for once, and refused when what answers is not a feed or does not have the stories the source brought before: then, if it is the right one, add it with add_source and stop following the old one. Never give a private address, since every user can see it. Tell the person the address first, since every user shares it. What the feed has published since comes with the next daily run, or with check_now.",
    access: 'full',
    asksOutside: true,
    input: valibot.strictObject({
        source: NAMED,
        newFeedUrl: valibot.pipe(FEED_URL, valibot.description('Where the feed itself is now, not the site.')),
        why: valibot.pipe(
            FILLED,
            valibot.description('How it is known that the feed moved there. It is kept in the record of the change.'),
        ),
        feedUrl: WHICH,
    }),
    run: async ({ source, newFeedUrl, why, feedUrl }, { env, actor }) => {
        const database = orm(env.DB);
        const { id } = await sourceNamed(database, actor.username, { name: source, feedUrl });
        return described(await operations.moveSource(database, actor, id, newFeedUrl, userAgent(env.SITE_ORIGIN), why));
    },
});

export const turnDownSource = tool({
    name: 'turn_down_source',
    title: 'Turn down a source',
    description:
        'Records that the person considered a feed the news does not know yet and does not want it, so that it is not suggested again. Nothing is followed, and the site is not asked for anything. Never give the address of a private feed, such as one made for a paying subscriber, since every user can see it: give the address of the site itself instead, and ask the person when an address looks paid or personal. Use it when they say no to a source you suggested. To stop one they follow, or turn down one that list_sources already lists, use set_source_following.',
    access: 'full',
    onlyAdds: true,
    input: valibot.strictObject({
        source: valibot.pipe(FILLED, valibot.description('The name of the publication.')),
        section: SECTION,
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
        'Stops the person following a source, so that nothing new comes to them from it, or has them follow one: one they stopped, or one another user added. Stopping one they never followed records that they turned it down. Only their own following changes. What one they come to follow has is scored for them at once, usually for a cent or less, which takes a minute or so: there is no need for check_now. Stories already collected stay, and either can be undone by doing the other. Each section of a publication is a source of its own, called such as "The Daily: Europe". Given only the name of a publication that has several, this lists them and changes nothing: ask the person which they mean, unless they have said, and call this once for each. Takes the name of a source that is already known; add_source adds a new one.',
    access: 'full',
    input: valibot.strictObject({
        source: NAMED,
        following: valibot.pipe(valibot.boolean(), valibot.description('True to follow it, false to stop.')),
        why: valibot.pipe(
            FILLED,
            valibot.description(
                "The person's reason, in their own words. It is kept with their following of it. Ask if unsaid.",
            ),
        ),
        feedUrl: WHICH,
    }),
    run: async ({ source, following, why, feedUrl }, { env, actor }) => {
        const database = orm(env.DB);
        const { id } = await sourceNamed(database, actor.username, { name: source, feedUrl });
        const feed = await operations.setFollowing(database, actor, id, following, why);
        if (following) {
            await bringIn(env, actor.username);
        }
        return changed(feed);
    },
});

export const setSourcePriority = tool({
    name: 'set_source_priority',
    title: 'Make a source a favorite or always shown',
    description:
        "Makes a source the person follows a favorite or always shown, or puts it back to normal. A favorite gets the benefit of the doubt when its stories are scored, but what they dislike is still left out. Everything from an always shown source is shown, even what they would otherwise have left out, so when it is not clear which they mean, ask. A source is one or the other, never both. Each section of a publication is a source of its own, called such as The Daily: Europe, so call this once for each they mean. Other users' are untouched. It bears only on stories scored after it, from the next daily run on: those already collected keep the scores they have, so tell the person not to expect a change today, unless they want check_now to score everything again. Setting another priority undoes it. list_sources says what each source is now.",
    access: 'full',
    input: valibot.strictObject({
        source: NAMED,
        priority: valibot.pipe(
            SOURCE_PRIORITY,
            valibot.description('What the source is to be for the person. normal takes away either of the others.'),
        ),
        why: valibot.pipe(
            FILLED,
            valibot.description(
                "The person's reason, in their own words. It is kept in the record of the change. Ask if unsaid.",
            ),
        ),
        feedUrl: WHICH,
    }),
    run: async ({ source, priority, why, feedUrl }, { env, actor }) => {
        const database = orm(env.DB);
        const { id } = await sourceNamed(database, actor.username, { name: source, feedUrl }, 'followed');
        const feed = await operations.setPriority(database, actor, id, priority, why);
        return { ...described(feed), priority: feed.priority };
    },
});
