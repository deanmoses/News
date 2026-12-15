import * as valibot from 'valibot';

// The fixed word lists the database, the Worker and the page all agree on. Each but SOURCE_CADENCE is a check
// constraint in api/src/db/schema.ts, so adding a word needs a migration.

/** How an item is taken in, which is also the tab it shows under: Articles, Videos or Podcasts. */
export const SOURCE_KIND = valibot.picklist(['read', 'watch', 'listen']);
export type SourceKind = valibot.InferOutput<typeof SOURCE_KIND>;

/**
 * How often a source publishes, which sets how long its items keep their full score on the page: a monthly essay waits
 * longer for the reader than a daily post. Evergreen writing counts as slower than it is published.
 */
export const SOURCE_CADENCE = valibot.picklist(['daily', 'weekly', 'monthly']);
export type SourceCadence = valibot.InferOutput<typeof SOURCE_CADENCE>;

/**
 * How the reader regards a source before any one item is judged: `favourite` starts with the benefit of the doubt, and
 * `exempt` is let past rules that would otherwise leave it out, as its note says.
 */
export const SOURCE_STANCE = valibot.picklist(['normal', 'favourite', 'exempt']);
export type SourceStance = valibot.InferOutput<typeof SOURCE_STANCE>;

/** What the reader did with an item: "I've read it", or "I won't read it". */
export const ITEM_STATE = valibot.picklist(['read', 'skipped']);
export type ItemState = valibot.InferOutput<typeof ITEM_STATE>;

/**
 * What started a run of the pipeline: the cron trigger, the reader's "Run now" on the status page, or a command given
 * by hand, which the run itself records when it finds nobody has.
 */
export const RUN_STARTER = valibot.picklist(['schedule', 'reader', 'hand']);
export type RunStarter = valibot.InferOutput<typeof RUN_STARTER>;

/**
 * Where an interest stands. A `priority` is one of the standing subjects, ranked among themselves by position; a
 * `boost` is a narrower or passing interest layered on top, often with an end date.
 */
export const INTEREST_STRENGTH = valibot.picklist(['priority', 'boost']);
export type InterestStrength = valibot.InferOutput<typeof INTEREST_STRENGTH>;

/** Where an interest's items come from: the feeds, a periodic web search, or both. */
export const INTEREST_FED_BY = valibot.picklist(['feeds', 'search', 'both']);
export type InterestFedBy = valibot.InferOutput<typeof INTEREST_FED_BY>;

/** What an interest asks for: pieces as they appear, or one briefing and then silence. */
export const INTEREST_WANTS = valibot.picklist(['trickle', 'briefing']);
export type InterestWants = valibot.InferOutput<typeof INTEREST_WANTS>;

/** Whether an example piece is one the reader liked or one he did not. */
export const EXAMPLE_VERDICT = valibot.picklist(['liked', 'disliked']);
export type ExampleVerdict = valibot.InferOutput<typeof EXAMPLE_VERDICT>;

/**
 * What an access token may do: `read` asks for anything and changes nothing; `full` does whatever its user could do
 * logged in.
 */
export const TOKEN_SCOPE = valibot.picklist(['read', 'full']);
export type TokenScope = valibot.InferOutput<typeof TOKEN_SCOPE>;

/**
 * How a change to the settings came in: from the page under a session, from something holding an access token, from
 * the pipeline, or from restoring a backup.
 */
export const CHANGE_VIA = valibot.picklist(['session', 'token', 'pipeline', 'restore']);
export type ChangeVia = valibot.InferOutput<typeof CHANGE_VIA>;

/** What kind of row a change to the settings changed; `settings` is all of them at once, as a restore changes them. */
export const CHANGE_SUBJECT = valibot.picklist([
    'source',
    'interest',
    'exclusion',
    'style_rule',
    'example',
    'settings',
]);
export type ChangeSubject = valibot.InferOutput<typeof CHANGE_SUBJECT>;
