import type { ItemState } from '@news/shared';
import type { IconName } from '#lib/ui/icons.ts';

// What the user sees the two ways of closing a story called. Moses expects to change these, so nothing else in the app
// spells them out, tests included: a new name is a change to this file alone. The API and the database go on calling them
// `read` and `skipped` whatever they are called here.

interface Closing {
    /** On the button and the swipe. */
    label: string;
    /** Over the folded section of what was closed so. */
    section: string;
    /** What doing it means for the user, in a few words: beside the button under a mouse, and under the label of a swipe. */
    means: string;
    icon: IconName;
}

export const CLOSING = {
    read: {
        label: 'Like',
        section: 'Liked',
        means: "Recommend to your followers. Doesn't affect your own recommendations.",
        icon: 'like',
    },
    skipped: {
        label: 'Nope',
        section: 'Nope',
        means: "Clear from your news. Doesn't affect your recommendations.",
        icon: 'reject',
    },
} as const satisfies Record<ItemState, Closing>;

/**
 * What someone who closed a story as `read` did, in a sentence: "Ada liked this". It has to fit after "have" too, as in
 * "haven't liked anything yet".
 */
export const DID = 'liked';
