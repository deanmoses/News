import * as valibot from 'valibot';
import { orm } from '../../db';
import { checkCost } from '../../pipeline/check-cost';
import { AlreadyRunning, startRun } from '../../pipeline/runs';
import { readPeople } from '../../reading-view/people';
import { Refused } from '../../settings/changes';
import { feedsOf } from '../../settings/feeds';
import { tool } from '../tool';

export const checkNow = tool({
    name: 'check_now',
    title: 'Check for new articles now',
    description:
        'Collects from the sources the person follows now, rather than at the next daily run, and scores what is new to them, with what the people they follow have read lately. A source that answered within the last hour is not asked again, though what it brought is scored. Use it when they ask for it, when they have just followed their first sources, or when they do not want to wait for a new one. With everythingAgain it also scores again everything they could still be shown, by their preferences and the priorities of their sources as they now are: for after a change that bears on it all, such as to the text about them. After a change to one like or dislike, rescore_items costs less. It costs money: call get_status first, which says how much under checkNow, and call this only once the person agrees to it. It takes a few minutes, or ten or more when there is much to score: get_status says when it has finished.',
    access: 'full',
    input: valibot.strictObject({
        everythingAgain: valibot.optional(
            valibot.pipe(
                valibot.boolean(),
                valibot.description(
                    'True to score again what they could still be shown as well. Leave it out to score only what is new.',
                ),
            ),
            false,
        ),
        agreedCents: valibot.pipe(
            valibot.number(),
            valibot.description('The cost in US cents the person agreed to. It is refused if it would now cost more.'),
        ),
    }),
    run: async ({ everythingAgain, agreedCents }, { env, actor }) => {
        const database = orm(env.DB);
        const [feeds, others] = await Promise.all([
            feedsOf(database, actor.username),
            readPeople(database, actor.username),
        ]);
        if (feeds.every(({ active }) => !active) && others.every(({ following }) => !following)) {
            throw new Refused(409, 'They follow no source and nobody yet, so there is nothing to collect.');
        }
        const { cents, everythingAgainCents } = await checkCost(database, actor.username, new Date());
        const cost = everythingAgain ? everythingAgainCents : cents;
        if (agreedCents < cost) {
            throw new Refused(409, `It would cost ${String(cost)} cents. Ask the person whether to go ahead at that.`);
        }
        try {
            const rescore = { readingView: true };
            await startRun(env, actor.username, { startedBy: 'user' }, everythingAgain ? { rescore } : {});
        } catch (error) {
            if (error instanceof AlreadyRunning) {
                throw new Refused(409, `${error.message}. Try again in a few minutes.`);
            }
            throw error;
        }
        return { started: true, costInCents: cost };
    },
});
