import * as valibot from 'valibot';
import { TAB_ITEM, TIMES_DONE } from './reading-view.ts';

/** Something that someone here has marked `read`, a cluster as one whichever version of it each of them read. */
export const SHARED_READ = valibot.object({
    ...valibot.pick(TAB_ITEM, ['id', 'ids', 'tab', 'link', 'title', 'source', 'publishedOn', 'image', 'icon', 'also'])
        .entries,
    /** The usernames of everyone else who has read it, in order of name, whether or not the user follows them. */
    readBy: valibot.array(valibot.string()),
    /** Whether the user has read it. That they would not is not said here, even to them. */
    youRead: valibot.boolean(),
});
export type SharedRead = valibot.InferOutput<typeof SHARED_READ>;

/** A part of what everyone here has read, the latest marked first. It never says when anyone read anything. */
export const WHAT_WE_READ = valibot.object({
    items: valibot.array(SHARED_READ),
    /** Where the next part starts, to ask for it by; null when there is no more. */
    next: valibot.nullable(valibot.number()),
    timesDone: TIMES_DONE,
});
export type WhatWeRead = valibot.InferOutput<typeof WHAT_WE_READ>;
