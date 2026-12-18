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
    /**
     * What doing it means for the user, a sentence each: beside the button under a mouse, and with the label of a swipe,
     * which gives each a line of its own.
     */
    means: readonly string[];
    /** The same in fewer letters, for a swipe on an item too narrow for `means` beside the label. */
    brief: readonly string[];
    icon: IconName;
}

export const CLOSING = {
    read: {
        label: 'Like',
        section: 'Liked',
        means: ['Recommend to your followers.', "Doesn't affect your own recommendations."],
        brief: ['Recommend to your followers.', "Doesn't affect your own recs."],
        icon: 'like',
    },
    skipped: {
        label: 'Nope',
        section: 'Nope',
        means: ['Clear from your news.', "Doesn't affect your recommendations."],
        brief: ['Clear from your news.', "Doesn't affect your recs."],
        icon: 'reject',
    },
} as const satisfies Record<ItemState, Closing>;

/** Putting a closed story back among the user's news: its name, and what it means in a few words, as `means` above. */
export const RESTORING = { label: 'Restore', means: ['Put back in your news.'] } as const;

/** Taking back, on What We're Reading, that the user closed a story as `read`: the same name there, and what it means. */
export const RETRACTING = { label: RESTORING.label, means: [`Take back your ${CLOSING.read.label}.`] } as const;

/** What `means` says as one line of text, as it is beside a button. */
export const inALine = (means: readonly string[]): string => means.join(' ');

/**
 * What someone who closed a story as `read` did, in a sentence: "Ada liked this". It has to fit after "have" too, as in
 * "haven't liked anything yet".
 */
export const DID = 'liked';
