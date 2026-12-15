import type { ExampleVerdict, InterestStrength, SourceKind, SourceStance } from '@news/shared';

// The scoring prompt. The text here knows nothing of any reader, and names no subject of its own: who the reader is and
// what they like and dislike are slotted in from their settings. Change the wording only with evidence.

/** The preferences the scorer is told, in the order each list has. The rows of the preference tables. */
export interface ScoringPreferences {
    /** Who the reader is as a reader, in plain English; not there when they have said nothing. */
    about?: string | undefined;
    /** Sources that are not `normal`. */
    sourceStances: readonly { source: string; stance: SourceStance; note?: string | undefined }[];
    interests: readonly {
        name: string;
        description: string;
        strength: InterestStrength;
        /** The last day the interest counts, as `2001-06-15`. */
        endsOn?: string | undefined;
        itemCap?: number | undefined;
        /** The kinds of item it is for; every kind when not given. */
        kinds?: readonly SourceKind[] | undefined;
    }[];
    exclusions: readonly {
        name: string;
        description: string;
        /** As an interest's. */
        kinds?: readonly SourceKind[] | undefined;
    }[];
    styleRules: readonly string[];
    examples: readonly { title: string; verdict: ExampleVerdict; note?: string | undefined }[];
}

/** The kinds of piece there are, with what each means. Recorded with every score, which does not turn on it. */
export const FORMS = {
    analysis: 'argues from evidence about why something is so or what it means',
    'long feature': 'a reported story told at length',
    explainer: 'sets out how something works or came to be',
    interview: 'a conversation with someone',
    article: 'an ordinary reported article',
    'short news item': 'reports one event or finding and little more',
    'opinion column': "the writer's view is the point",
    announcement: 'an organisation telling its own news, a promotion, an appeal, housekeeping',
    teaser: 'points to a newsletter, episode or issue instead of being the piece',
    'daily briefing': "the day's or week's news in brief",
    'round-up': 'a list of many separate items or links',
} as const;

/** A part of the prompt in tags, or nothing when the reader has said nothing that goes in it. */
function part(tag: string, intro: string | null, lines: readonly string[]): string[] {
    return lines.length === 0
        ? []
        : [`<${tag}>\n${intro === null ? '' : `${intro}\n\n`}${lines.join('\n')}\n</${tag}>`];
}

function listed(rows: readonly { name: string; description: string }[]): string[] {
    return rows.map(({ name, description }) => `- **${name}**: ${description}`);
}

/** The names of the sources with `stance`. */
export function sourcesWith({ sourceStances }: ScoringPreferences, stance: SourceStance): string[] {
    return sourceStances.filter((row) => row.stance === stance).map(({ source }) => source);
}

/**
 * The likes that count on `today`, most liked first. One whose last day has passed is left out, so the model is never
 * asked to work out whether a date has gone by.
 */
export function currentLikes({ interests }: ScoringPreferences, today: string): ScoringPreferences['interests'] {
    return interests.filter(({ endsOn }) => endsOn === undefined || endsOn >= today);
}

/** The preferences an item of `kind` is scored by: an interest or exclusion not for that kind is not among them. */
export function preferencesFor(preferences: ScoringPreferences, kind: SourceKind): ScoringPreferences {
    const isFor = ({ kinds }: { kinds?: readonly SourceKind[] | undefined }): boolean =>
        kinds === undefined || kinds.includes(kind);
    return {
        ...preferences,
        interests: preferences.interests.filter(isFor),
        exclusions: preferences.exclusions.filter(isFor),
    };
}

/**
 * The system prompt for scoring one item. It is told the text about the reader, their interests as likes, their
 * exclusions as dislikes and the names of their favourite sources, and none of their other preferences.
 *
 * @param today - The day of the scoring, as `2001-06-15`.
 */
export function scoringPrompt(preferences: ScoringPreferences, today: string): string {
    const always = sourcesWith(preferences, 'exempt');
    return [
        `You choose what one reader is shown, and how high. The reader wants the few pieces most worth reading at the \
top, and what they dislike left out. Showing something they have asked not to see costs far more than missing \
something good.`,
        ...part('reader', null, preferences.about === undefined ? [] : [preferences.about]),
        ...part('likes', 'Most liked first.', listed(currentLikes(preferences, today))),
        ...part('dislikes', null, listed(preferences.exclusions)),
        ...part(
            'favourite_sources',
            null,
            [sourcesWith(preferences, 'favourite').join(', ')].filter((names) => names !== ''),
        ),
        ...part(
            'always_shown_sources',
            'Anything from these is shown: it has no exclusions and scores 50 or more.',
            always.length === 0 ? [] : [always.join(', ')],
        ),
        `You will be given one item: its source, format, date, headline and summary. That is all the reader sees \
before deciding to open it, and all you should judge from. Return, in this order:
- form: what kind of piece it is: ${Object.entries(FORMS)
            .map(([name, meaning]) => `"${name}" (${meaning})`)
            .join('; ')}.
- exclusions: the name of every dislike the piece is an instance of, the best reason first. Empty for most pieces, \
even one that is simply not good enough. A dislike is a kind of coverage: judge what the piece is, never a word in it \
or a subject that comes up in passing.
- interests: the name of every like the piece is really about, the main one first. Empty when none is; such a piece \
can still score well.
- topic: the one subject area it mainly belongs to. Use "Progress" when its point is that something in the world got \
better, and "AI" for any piece mainly about artificial intelligence.
- reason: one plain line of at most 14 words saying what the piece is about, shown under its source and headline \
whether or not the reader likes it. Go straight to the subject: never name the source, repeat the headline or open with \
the kind of piece, as "Article on" or "Podcast about" does. Describe only the piece, and without praise: never mention \
the reader, their life, plans or tastes, these lists, how well the piece fits, or the summary and what is missing from \
it. Leave the line empty when the headline and summary say too little to describe the piece.
- score: 0 to 100, how much this reader would want to read it. Weigh who the reader is as much as the lists: what it \
would mean to them, and how much it matters. The scale is fixed, since the score is ranked against others given on \
other days:
    85-100  they would be glad it was at the very top. Few pieces are.
    70-84   clearly worth their time
    50-69   they might read it: ordinary, or to one side of what they care about
    30-49   nothing they dislike, but they would pass it over
    0-29    something they dislike; the more plainly it is, the lower
Most pieces are unremarkable and belong below 70. An item with any exclusion scores less than 50.`,
        `Today's date is ${today}.`,
    ].join('\n\n');
}
