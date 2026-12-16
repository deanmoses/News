import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import { RETRY_SUBJECT, RUN_STARTER } from './vocabulary.ts';

/**
 * What the reading view's header needs of the pipeline: when its latest run started, and whether the user's news
 * is coming. It is `failed` when the run did not finish, scored nothing of what it had to or is overdue. A feed in trouble
 * is no part of it: the status page names those.
 */
export const RUN_HEALTH = valibot.object({
    at: MOMENT,
    health: valibot.picklist(['good', 'failed']),
});
export type RunHealth = valibot.InferOutput<typeof RUN_HEALTH>;

/**
 * One run of the pipeline, as the status page lists it for a user: one of their own, or a daily run that is going or
 * failed.
 */
export const RUN = valibot.object({
    id: valibot.number(),
    startedAt: MOMENT,
    finishedAt: valibot.nullable(MOMENT),
    startedBy: RUN_STARTER,
    /**
     * `good` only when every part of it worked: no step threw, nothing was left unscored and grouping had no trouble. What
     * a site or Apple did not answer is that source's trouble and not the run's.
     */
    state: valibot.picklist(['running', 'good', 'failed']),
    /** Why the run as a whole stopped, when it did. */
    error: valibot.nullable(valibot.string()),
    /** What the run did for the user, each null when it did not get that far. */
    newItems: valibot.nullable(valibot.number()),
    scored: valibot.nullable(valibot.number()),
    /** Items the run meant to score and did not. */
    unscored: valibot.nullable(valibot.number()),
    /** Why each request to the scoring model that scored nothing did so. */
    stopped: valibot.array(valibot.string()),
    /** Why the model's answer about which items repeat one another was not used, when it was not. */
    groupingStopped: valibot.nullable(valibot.string()),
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

/** A source the user follows that has given no answer for days. */
const TROUBLE = valibot.object({
    source: valibot.string(),
    /** What gave none: the source's own feed, or Apple Podcasts, without which its episodes have no page to open. */
    subject: RETRY_SUBJECT,
    error: valibot.string(),
    /** The day it began. */
    since: DAY,
    /** Whether the feed has ever answered. */
    hasAnswered: valibot.boolean(),
});
export type Trouble = valibot.InferOutput<typeof TROUBLE>;

/** What `GET /api/runs` answers: the sources in trouble, and the latest runs, newest first. */
export const RUNS = valibot.object({
    troubles: valibot.array(TROUBLE),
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
