import * as valibot from 'valibot';
import { FILLED } from './settings.ts';
import { SOURCE_KIND } from './vocabulary.ts';

/**
 * A source that somebody here follows, as any user may know it: one name of one kind, however many feeds go by it. What
 * anyone else thinks of it, its priority for them or why they stopped following it, is never said.
 */
export const SHARED_SOURCE = valibot.object({
    name: valibot.string(),
    kind: SOURCE_KIND,
    /** What it is, in a few words; null until someone says. */
    description: valibot.nullable(valibot.string()),
    /** The site, channel or show itself, where one can be told. */
    site: valibot.nullable(valibot.string()),
    /** Whether the one asking follows any feed of it. */
    following: valibot.boolean(),
    /** Everyone else who follows any feed of it, by name. */
    followedBy: valibot.array(valibot.string()),
});
export type SharedSource = valibot.InferOutput<typeof SHARED_SOURCE>;

/** What `GET /api/sources` answers: every source that anyone follows, those that most follow first and then by name. */
export const ALL_SOURCES = valibot.object({ sources: valibot.array(SHARED_SOURCE) });
export type AllSources = valibot.InferOutput<typeof ALL_SOURCES>;

/** Which source to follow or stop following, all its feeds together. */
export const SOURCE_FOLLOWING_BODY = valibot.strictObject({ name: FILLED, kind: SOURCE_KIND });
