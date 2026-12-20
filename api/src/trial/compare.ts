import type { Compared, Comparison } from '@news/shared';
import type { Orm } from '../db';
import { dislikesOf } from '../reading-view/left-out';
import { scoredRows } from '../reading-view/read';
import { standings } from '../reading-view/standing';

/** How far apart an item's two scores must be for it to count as moved. Scoring one prompt twice moves many by less. */
const MOVED = 10;
/** How many of those that moved most the trial's page names each way: the largest changes are the least likely chance. */
const MOST = 10;

/**
 * What the trial would change of the reading view: which items would join those that made the cut, which would leave
 * them and which would move, by where each stands under the live scores and under the trial's. Only what the user can
 * open is counted, as in the reading view itself.
 *
 * The trial's own page is answered the same changes sorted otherwise, by what a user can judge: what a dislike would
 * newly leave out; what one no longer would; and of all else only what moved most, since a small move cannot be told
 * from chance.
 */
export async function compare(database: Orm, username: string, trialId: number, now: Date): Promise<Comparison> {
    const [{ rows }, disliked, wouldDislike] = await Promise.all([
        scoredRows(database, username, now, trialId),
        dislikesOf(database, username),
        dislikesOf(database, username, trialId),
    ]);
    const under = standings(rows, now);
    const live = standings(
        rows.map((row) => ({ ...row, score: row.live.score, category: row.live.category })),
        now,
    );
    const comparison: Comparison = {
        madeCut: { now: 0, trial: 0 },
        joins: [],
        leaves: [],
        moved: [],
        nowLeftOut: [],
        noLongerLeftOut: [],
        movedUp: [],
        movedDown: [],
    };
    const change = ({ now: before, trial }: Compared): number => trial.score - before.score;
    for (const row of rows.filter(({ canOpen }) => canOpen)) {
        const isInNow = live.get(row.id)?.is === 'madeCut';
        const isInUnder = under.get(row.id)?.is === 'madeCut';
        comparison.madeCut.now += isInNow ? 1 : 0;
        comparison.madeCut.trial += isInUnder ? 1 : 0;
        const compared: Compared = {
            id: row.id,
            tab: row.tab,
            link: row.link,
            title: row.title,
            source: row.source,
            publishedOn: row.publishedOn,
            now: row.live,
            trial: { score: row.score, category: row.category, reason: row.why },
        };
        if (isInUnder && !isInNow) {
            comparison.joins.push(compared);
        } else if (isInNow && !isInUnder) {
            comparison.leaves.push(compared);
        } else if (isInNow && Math.abs(change(compared)) >= MOVED) {
            comparison.moved.push(compared);
        }
        if (isInNow && under.get(row.id)?.is === 'leftOut' && wouldDislike.includes(row.category)) {
            comparison.nowLeftOut.push(compared);
        } else if (isInUnder && live.get(row.id)?.is === 'leftOut' && disliked.includes(row.live.category)) {
            comparison.noLongerLeftOut.push(compared);
        } else if ((isInNow || isInUnder) && Math.abs(change(compared)) >= MOVED) {
            (change(compared) > 0 ? comparison.movedUp : comparison.movedDown).push(compared);
        }
    }
    const byId = (first: Compared, second: Compared): number => first.id.localeCompare(second.id);
    const bestNow = (first: Compared, second: Compared): number =>
        second.now.score - first.now.score || byId(first, second);
    const bestUnder = (first: Compared, second: Compared): number =>
        second.trial.score - first.trial.score || byId(first, second);
    const mostMoved = (first: Compared, second: Compared): number =>
        Math.abs(change(second)) - Math.abs(change(first)) || byId(first, second);
    comparison.joins.sort(bestUnder);
    comparison.leaves.sort(bestNow);
    comparison.moved.sort(mostMoved);
    comparison.nowLeftOut.sort(bestNow);
    comparison.noLongerLeftOut.sort(bestUnder);
    comparison.movedUp = comparison.movedUp.toSorted(mostMoved).slice(0, MOST);
    comparison.movedDown = comparison.movedDown.toSorted(mostMoved).slice(0, MOST);
    return comparison;
}
