import type { Compared, Comparison } from '@news/shared';
import type { Orm } from '../db';
import { scoredRows } from '../page/read';
import { standings } from '../page/standing';

/** How far apart an item's two scores must be for it to count as moved. Scoring one prompt twice moves many by less. */
const MOVED = 10;

/**
 * What the trial would change of the page: which items would join it, which would leave it and which would move, by
 * where each stands under the live scores and under the trial's. Only what the reader can open is counted, as on the
 * page.
 */
export async function compare(database: Orm, trialId: number, now: Date): Promise<Comparison> {
    const rows = await scoredRows(database, now, trialId);
    const under = standings(rows, now);
    const live = standings(
        rows.map((row) => ({ ...row, score: row.live.score })),
        now,
    );
    const comparison: Comparison = { onPage: { now: 0, trial: 0 }, joins: [], leaves: [], moved: [] };
    for (const row of rows.filter(({ canOpen }) => canOpen)) {
        const isOnNow = live.get(row.id)?.is === 'page';
        const isOnUnder = under.get(row.id)?.is === 'page';
        comparison.onPage.now += isOnNow ? 1 : 0;
        comparison.onPage.trial += isOnUnder ? 1 : 0;
        const compared: Compared = {
            id: row.id,
            title: row.title,
            source: row.source,
            publishedOn: row.publishedOn,
            now: row.live,
            trial: { score: row.score, category: row.category, reason: row.why },
        };
        if (isOnUnder && !isOnNow) {
            comparison.joins.push(compared);
        } else if (isOnNow && !isOnUnder) {
            comparison.leaves.push(compared);
        } else if (isOnNow && Math.abs(row.score - row.live.score) >= MOVED) {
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
