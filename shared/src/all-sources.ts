import * as valibot from 'valibot';
import { FILLED } from './settings.ts';
import { SOURCE_KIND, SOURCE_PRIORITY } from './vocabulary.ts';

/**
 * A source that somebody here follows, or that the one asking stopped with a button, as that user may know it: one name of
 * one kind, however many feeds go by it. What anyone else thinks of it, its priority for them or why they stopped
 * following it, is never said.
 */
export const SHARED_SOURCE = valibot.object({
    name: valibot.string(),
    kind: SOURCE_KIND,
    /** What it is, in a few words; null until someone says. */
    description: valibot.nullable(valibot.string()),
    /** The site, channel or show itself, where one can be told. */
    site: valibot.nullable(valibot.string()),
    /** Where the icon of the site its latest item is on is served, when it has one, as in the reading view. */
    icon: valibot.nullable(valibot.string()),
    /** Whether the one asking follows any feed of it. */
    following: valibot.boolean(),
    /** Its priority for the one asking, which it keeps while they do not follow it. */
    priority: SOURCE_PRIORITY,
    /** The addresses of its feeds that the one asking follows, or of all that are offered when they follow none. */
    feedUrls: valibot.array(valibot.string()),
    /** Everyone else who follows any feed of it, by name. */
    followedBy: valibot.array(valibot.string()),
});
export type SharedSource = valibot.InferOutput<typeof SHARED_SOURCE>;

/** What `GET /api/sources` answers: every source there is to follow or to stop following, those that most follow first and then by name. */
export const ALL_SOURCES = valibot.object({ sources: valibot.array(SHARED_SOURCE) });
export type AllSources = valibot.InferOutput<typeof ALL_SOURCES>;

/** Which source to follow or stop following, all its feeds together. */
export const SOURCE_FOLLOWING_BODY = valibot.strictObject({ name: FILLED, kind: SOURCE_KIND });

/** What a source's priority for the user is to be, on every feed they have of that name, whatever its kind. */
export const SOURCE_PRIORITY_BY_NAME_BODY = valibot.strictObject({ name: FILLED, priority: SOURCE_PRIORITY });
