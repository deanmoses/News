import * as valibot from 'valibot';

// The fixed word lists the database, the Worker and the app all agree on. Each but SOURCE_CADENCE is a check
// constraint in api/src/db/schema.ts, so adding a word needs a migration.

/** How an item is taken in, which is also the tab it shows under: Articles, Videos or Podcasts. */
export const SOURCE_KIND = valibot.picklist(['read', 'watch', 'listen']);
export type SourceKind = valibot.InferOutput<typeof SOURCE_KIND>;

/**
 * How often a source publishes, which sets how long its items keep their full score: a monthly essay waits
 * longer for the user than a daily post. Evergreen writing counts as slower than it is published.
 */
export const SOURCE_CADENCE = valibot.picklist(['daily', 'weekly', 'monthly']);
export type SourceCadence = valibot.InferOutput<typeof SOURCE_CADENCE>;

/**
 * A source's priority: how the user regards it before any one item is judged: a `favorite` starts with the benefit of the doubt, and
 * everything from an `always shown` one is shown, whatever else applies.
 */
export const SOURCE_PRIORITY = valibot.picklist(['normal', 'favorite', 'always shown']);
export type SourcePriority = valibot.InferOutput<typeof SOURCE_PRIORITY>;

/** How the user closed an item. What they see each called is the app's to say, in `web/src/lib/wording.ts`. */
export const ITEM_STATE = valibot.picklist(['read', 'skipped']);
export type ItemState = valibot.InferOutput<typeof ITEM_STATE>;

/**
 * Where a user was when they opened or closed an item: a `tab`'s own stories, its "Left out", its lists of what was
 * `closed`, the `search`, whatever section of it, or What We're Reading. It is recorded for the user to be told of
 * their own reading, and nothing is ranked by it.
 */
export const PLACE = valibot.picklist(['tab', 'left out', 'closed', 'search', 'what we read']);
export type Place = valibot.InferOutput<typeof PLACE>;

/**
 * What started a run of the pipeline: the cron trigger, the user's button on the status page, or a command given
 * by hand, which the run itself records when it finds nobody has.
 */
export const RUN_STARTER = valibot.picklist(['schedule', 'user', 'hand']);
export type RunStarter = valibot.InferOutput<typeof RUN_STARTER>;

/** What of a source is asked again when it gave no answer: its own feed, or Apple Podcasts about a podcast's episodes. */
export const RETRY_SUBJECT = valibot.picklist(['feed', 'apple']);
export type RetrySubject = valibot.InferOutput<typeof RETRY_SUBJECT>;

/**
 * What an access token may do: `read` asks for anything and changes nothing; `full` does whatever its user could do
 * logged in.
 */
export const TOKEN_SCOPE = valibot.picklist(['read', 'full']);
export type TokenScope = valibot.InferOutput<typeof TOKEN_SCOPE>;

/**
 * How a change to the settings came in: from the app under a session, from something holding an access token, from
 * the pipeline, or from restoring a backup.
 */
export const CHANGE_VIA = valibot.picklist(['session', 'token', 'pipeline', 'restore']);
export type ChangeVia = valibot.InferOutput<typeof CHANGE_VIA>;

/**
 * What kind of row a change to the settings changed; `settings` is all of them at once, as a restore changes them. There
 * are no style rules or examples any more, and a like was once an `interest` and a dislike an `exclusion`, but the record still holds
 * the changes made under those names.
 */
export const CHANGE_SUBJECT = valibot.picklist([
    'source',
    'about',
    'like',
    'dislike',
    'interest',
    'exclusion',
    'style_rule',
    'example',
    'settings',
]);
export type ChangeSubject = valibot.InferOutput<typeof CHANGE_SUBJECT>;
