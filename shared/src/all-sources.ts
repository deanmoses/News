import * as valibot from 'valibot';
import { DAY } from './dates.ts';
import { ADD_SOURCE_BODY, FILLED, ID } from './settings.ts';
import { SOURCE_KIND, SOURCE_PRIORITY } from './vocabulary.ts';

/**
 * A source that somebody here follows, or that the one asking stopped with a button, as that user may know it: one title of
 * one kind, so each section of a publication is one. It has several feeds only when they go by the same title. What anyone else thinks of it, its priority for them or why they stopped
 * following it, is never said.
 */
export const SHARED_SOURCE = valibot.object({
    name: valibot.string(),
    /** Which part of the publication it is; null for the whole. */
    section: valibot.nullable(valibot.string()),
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

/** Where to look for something to follow: a site, a feed, a channel or a show in Apple Podcasts, as the user pasted it. */
export const FIND_SOURCES_BODY = valibot.strictObject({ url: FILLED });

/** A feed found at a URL, whether or not anyone here follows it. */
export const FOUND_SOURCE = valibot.object({
    /** As `GET /api/sources` would have it, of this feed alone. */
    source: SHARED_SOURCE,
    /** The titles of its latest items, the newest first. */
    latest: valibot.array(valibot.string()),
    /** The day of the newest of them; null when it has none. */
    newest: valibot.nullable(DAY),
    /** What adds it. */
    add: ADD_SOURCE_BODY,
    /** Its id when the user stopped following it or turned it down, since it is then turned on again and not added. */
    stoppedId: valibot.nullable(ID),
});
export type FoundSource = valibot.InferOutput<typeof FOUND_SOURCE>;

/** What `POST /api/sources/find` answers. */
export const FOUND_SOURCES = valibot.object({ found: valibot.array(FOUND_SOURCE) });
export type FoundSources = valibot.InferOutput<typeof FOUND_SOURCES>;

/** What tells one source from another: a magazine and its podcast may share a name. */
const WHICH_SOURCE = { name: FILLED, section: valibot.nullable(FILLED), kind: SOURCE_KIND };

/** Which source to follow or stop following. */
export const SOURCE_FOLLOWING_BODY = valibot.strictObject(WHICH_SOURCE);

/** What a source's priority for the user is to be. */
export const SOURCE_PRIORITY_BY_TITLE_BODY = valibot.strictObject({ ...WHICH_SOURCE, priority: SOURCE_PRIORITY });
