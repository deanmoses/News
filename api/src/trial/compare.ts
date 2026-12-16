import type { Compared, Comparison } from '@news/shared';
import type { Orm } from '../db';
import { scoredRows } from '../reading-view/read';
import { standings } from '../reading-view/standing';

/** How far apart an item's two scores must be for it to count as moved. Scoring one prompt twice moves many by less. */
const MOVED = 10;

/**
 * What the trial would change of the reading view: which items would join those that made the cut, which would leave
 * them and which would move, by where each stands under the live scores and under the trial's. Only what the user can
 * open is counted, as in the reading view itself.
 */
export async function compare(database: Orm, username: string, trialId: number, now: Date): Promise<Comparison> {
    const { rows } = await scoredRows(database, username, now, trialId);
    const under = standings(rows, now);
    const live = standings(
        rows.map((row) => ({ ...row, score: row.live.score, category: row.live.category })),
        now,
    );
    const comparison: Comparison = { madeCut: { now: 0, trial: 0 }, joins: [], leaves: [], moved: [] };
    for (const row of rows.filter(({ canOpen }) => canOpen)) {
        const isInNow = live.get(row.id)?.is === 'madeCut';
        const isInUnder = under.get(row.id)?.is === 'madeCut';
        comparison.madeCut.now += isInNow ? 1 : 0;
        comparison.madeCut.trial += isInUnder ? 1 : 0;
        const compared: Compared = {
            id: row.id,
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
        } else if (isInNow && Math.abs(row.score - row.live.score) >= MOVED) {
            comparison.moved.push(compared);
        }
    }
    const change = ({ now: before, trial }: Compared): number => Math.abs(trial.score - before.score);
    comparison.joins.sort(
        (first, second) => second.trial.score - first.trial.score || first.id.localeCompare(second.id),
    );
    comparison.leaves.sort((first, second) => second.now.score - first.now.score || first.id.localeCompare(second.id));
    comparison.moved.sort((first, second) => change(second) - change(first) || first.id.localeCompare(second.id));
    return comparison;
}
