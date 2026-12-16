import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import { RUN_STARTER } from './vocabulary.ts';

/**
 * What the reading view's header needs of the pipeline: when its latest run started, and how well all is. It is a
 * `warning` when that run finished with some part missing, as a feed that did not answer, and `failed` when the run did
 * not finish, scored nothing of what it had to or is overdue: the two the status page tells apart in the same way.
 */
export const RUN_HEALTH = valibot.object({
    at: MOMENT,
    health: valibot.picklist(['good', 'warning', 'failed']),
});
export type RunHealth = valibot.InferOutput<typeof RUN_HEALTH>;

/**
 * One run of the pipeline, as the status page lists it for a user. What went wrong in it for another user alone, with a
 * source this one does not follow or with scoring for the other, is not in it.
 */
export const RUN = valibot.object({
    id: valibot.number(),
    startedAt: MOMENT,
    finishedAt: valibot.nullable(MOMENT),
    startedBy: RUN_STARTER,
    /**
     * `good` only when every part worked: no step threw, no feed failed, nothing was left unscored, grouping had no
     * trouble and Apple answered for every podcast asked about.
     */
    state: valibot.picklist(['running', 'good', 'failed']),
    /** Why the run as a whole stopped, when it did. */
    error: valibot.nullable(valibot.string()),
    /** What the run did, each null when it did not get that far. The feeds and the scores are the user's. */
    feeds: valibot.nullable(valibot.number()),
    newItems: valibot.nullable(valibot.number()),
    scored: valibot.nullable(valibot.number()),
    /** Items the run meant to score and did not. */
    unscored: valibot.nullable(valibot.number()),
    /** Each feed that gave nothing, why, and the day it last answered: null if it never has. */
    failedFeeds: valibot.array(
        valibot.object({
            source: valibot.string(),
            error: valibot.string(),
            lastCollected: valibot.nullable(DAY),
        }),
    ),
    /** Why each request to the scoring model that scored nothing did so. */
    stopped: valibot.array(valibot.string()),
    /** Why the model's answer about which items repeat one another was not used, when it was not. */
    groupingStopped: valibot.nullable(valibot.string()),
    /** Each podcast that was not found in Apple Podcasts or that it gave no episodes for, and why. */
    appleFailed: valibot.array(valibot.object({ source: valibot.string(), error: valibot.string() })),
});
export type Run = valibot.InferOutput<typeof RUN>;

/** Whether a run had items to score and scored none, as when the scoring model's account is out of credit. */
export function scoredNothing({ scored, unscored }: Pick<Run, 'scored' | 'unscored'>): boolean {
    return scored === 0 && unscored !== null && unscored > 0;
}

/**
 * How a run is marked for a person. One that did not finish, or that had items to score and scored none, so that
 * nothing new is shown, is worse than one that finished with something missing.
 */
export type RunMark = 'good' | 'warning' | 'failed' | 'running';

export function markOf(run: Pick<Run, 'state' | 'error' | 'scored' | 'unscored'>): RunMark {
    if (run.state !== 'failed') {
        return run.state;
    }
    return run.error === null && !scoredNothing(run) ? 'warning' : 'failed';
}

/** What `GET /api/runs` answers: the latest runs, newest first. */
export const RUNS = valibot.object({
    runs: valibot.array(RUN),
    /** When a scheduled run was due and none started, as a time; null when none is overdue. */
    missed: valibot.nullable(MOMENT),
    /** When the next scheduled run is due; null before the first has shown what the schedule is. */
    next: valibot.nullable(MOMENT),
});
export type Runs = valibot.InferOutput<typeof RUNS>;

/**
 * What `POST /api/runs` may be given, to have the run score again what it names: the sources with these ids and
 * any others of the same names, as after a change to their priority, or `readingView`, everything the reading view could
 * still show, as after a change to the text about the user, a like or a dislike. Without it the run scores only what is new.
 */
export const RUN_BODY = valibot.strictObject({
    rescore: valibot.optional(
        valibot.union([
            valibot.literal('readingView'),
            valibot.strictObject({
                sources: valibot.pipe(
                    valibot.array(valibot.pipe(valibot.number(), valibot.integer())),
                    valibot.minLength(1),
                ),
            }),
        ]),
    ),
});
export type RunBody = valibot.InferOutput<typeof RUN_BODY>;

/** What `GET /api/runs/rescore` answers: how many items the rescore asked about would score again, and about what that costs. */
export const RESCORE_COUNT = valibot.object({ items: valibot.number(), cents: valibot.number() });
export type RescoreCount = valibot.InferOutput<typeof RESCORE_COUNT>;
