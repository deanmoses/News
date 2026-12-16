import { FILLED } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../../db';
import { bringIn } from '../../pipeline/runs';
import { readPeople, setFollowingPerson } from '../../reading-view/people';
import { tool } from '../tool';

export const listPeople = tool({
    name: 'list_people',
    title: 'List the people',
    description:
        'Everyone else who reads here, with whether the person follows them and whether they follow the person. Use it when asked who is here, whom they follow or who follows them. Following is one way and needs no approval: what the followed one has marked as read lately comes into this person’s own reading view, labeled, unless it matches a dislike of theirs. Whom anyone else follows is private, and nothing here can tell.',
    access: 'read',
    input: valibot.strictObject({}),
    run: async (_input, { env, actor }) => ({ people: await readPeople(orm(env.DB), actor.username) }),
});

export const setPersonFollowing = tool({
    name: 'set_person_following',
    title: 'Follow a person or stop following them',
    description:
        'Has the person follow someone else who reads here, or stop. What the followed one has marked as read is then labeled with their name wherever the person sees it, and what they read lately comes into the reading view near the top, whatever their own likes, unless it matches a dislike. What has not been scored for the person yet is scored at once, which takes a minute or so: there is no need for check_now. The followed one can see who follows them. Either can be undone by doing the other. For a site, channel or podcast, use set_source_following.',
    access: 'full',
    input: valibot.strictObject({
        name: valibot.pipe(FILLED, valibot.description('The name of the one to follow, as list_people gives it.')),
        following: valibot.pipe(valibot.boolean(), valibot.description('True to follow them, false to stop.')),
    }),
    run: async ({ name, following }, { env, actor }) => {
        const person = await setFollowingPerson(orm(env.DB), actor.username, name, following);
        if (following) {
            await bringIn(env, actor.username);
        }
        return person;
    },
});
