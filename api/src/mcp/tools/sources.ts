import { FEED_URL, FILLED } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { setFollowing } from '../../settings/sources';
import { tool } from '../tool';

export const followSource = tool({
    name: 'set_source_following',
    title: 'Follow a source or stop following it',
    description:
        'Stops the person following one feed of a source, so that nothing new comes to them from it, or has them follow one: one they stopped, or one another reader added. Only their own following changes. Items already collected stay, and either can be undone by doing the other. Most sources have one feed, and the name is enough. Some have several, such as the sections of a magazine: without feedUrl those are listed and nothing changes, so ask the person which they mean, unless they have said, and call this once for each. Takes the name of a source that is already known; it cannot add a new one.',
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
    run: async ({ source, following, why, feedUrl }, { env, actor }) => {
        const feed = await setFollowing(orm(env.DB), actor, { name: source, following, why, feedUrl });
        return {
            source: feed.name,
            feedUrl: feed.feedUrl,
            following: feed.active,
            stoppedBecause: feed.inactiveReason,
        };
    },
});
