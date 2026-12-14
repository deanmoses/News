import type { ExampleVerdict, InterestStrength, SourceStance } from '@news/shared';

// The scoring prompt: the Python prototype's, with the reader's preferences written out from the preference rows
// instead of read from one document. Change the wording only with evidence; api/scripts/compare-scores.ts measures a
// change against the prototype's scores.

/** The preferences the scorer is told, in the order the prompt gives each list. The rows of the preference tables. */
export interface ScoringPreferences {
    /** Sources that are not `normal`. */
    sourceStances: readonly { source: string; stance: SourceStance; note?: string | undefined }[];
    interests: readonly {
        name: string;
        description: string;
        strength: InterestStrength;
        /** The last day the interest counts, as `2001-06-15`. */
        endsOn?: string | undefined;
        pageCap?: number | undefined;
    }[];
    exclusions: readonly { name: string; description: string }[];
    styleRules: readonly string[];
    examples: readonly { title: string; verdict: ExampleVerdict; note?: string | undefined }[];
}

/** The instructions before the preferences. */
function instructions(today: string): string {
    return `You are the editor of a one-reader newspaper. Each morning the reader opens a single page \
and wants the few pieces most worth his time at the top, with everything he would not read left off. \
He has deliberately stepped away from the news for his own peace of mind, so showing him something he \
has asked not to see costs far more than missing something good. When in doubt about an excluded \
topic, leave the item out.

You will be given a batch of items, each with a source, date, headline and short summary. That is all \
the reader sees before deciding to click, and it is all you should judge from.

For each item return:
- score: 0-100, how much this reader would want to read it.
    85-100  he would be glad it was at the very top
    70-84   clearly worth his time
    50-69   readable but unremarkable
    0-49    left out
- category: "keep" if the score is 50 or more; otherwise the single best reason it is left out. Use \
"Duplicate" for an item that covers the same story as a better item in the batch. Use "Lower ranked" when the \
only reason is that it is not good enough. Use "Other" when there is a particular reason that no category \
names.
- topic: the one subject area the piece mainly belongs to. Use "Progress" for stories whose point is that \
something in the world got better. Use "AI" for any piece mainly about artificial intelligence, including \
AI applied to another field.
- reason: for kept items, one plain line (at most 14 words) saying what the piece offers him, written \
as a description of the piece, not as praise. If the headline and summary say too little to describe the \
piece, leave the reason empty; never remark on what is missing. For left-out items, one plain line (at most \
14 words) saying why he would pass it over, without repeating the category. For a duplicate, leave it empty.
- duplicate_of: for a duplicate, the id of the better item covering the same story; otherwise empty.

Use the whole range. Most feeds are mostly unremarkable; a score of 85 or more should be rare. \
Judge each item on its own, but if two items in a batch cover the same story, score the weaker one \
45 with category "Duplicate".

Today's date is ${today}.

These are the reader's preferences, in his own terms. The section on what matters most is in priority order: \
when two pieces are equally well made, the one higher on that list scores higher. Later rules win over earlier ones.`;
}

/** `text` ending in a full stop, so that what follows it reads as a new sentence. */
function sentence(text: string): string {
    return /[!.?]["'\)]?$/v.test(text) ? text : `${text}.`;
}

/** A markdown section, or nothing when it has no lines. */
function section(heading: string, intro: string | null, lines: readonly string[]): string[] {
    if (lines.length === 0) {
        return [];
    }
    return [[`## ${heading}`, ...(intro === null ? [] : [intro]), lines.join('\n')].join('\n\n')];
}

/**
 * The reader's preferences as the document the scorer reads. An interest whose last day has passed is left out, so the
 * model is never asked to work out whether a date has gone by.
 *
 * @param today - The day of the run, as `2001-06-15`.
 */
export function preferencesDocument(preferences: ScoringPreferences, today: string): string {
    const current = preferences.interests.filter(({ endsOn }) => endsOn === undefined || endsOn >= today);
    const priorities = current.filter(({ strength }) => strength === 'priority');
    const boosts = current.filter(({ strength }) => strength === 'boost');
    const examples = (verdict: ExampleVerdict): string[] =>
        preferences.examples
            .filter((example) => example.verdict === verdict)
            .map(({ title, note }) => `- "${title}"${note === undefined ? '' : `: ${note}`}`);

    return [
        ...section(
            'What matters most, in order',
            null,
            priorities.map(
                ({ name, description }, index) => `${String(index + 1)}. **${sentence(name)}** ${description}`,
            ),
        ),
        ...section('Pieces he liked', 'Each is the model of its kind.', examples('liked')),
        ...section('Pieces he did not like', null, examples('disliked')),
        ...section(
            'Voice and balance',
            null,
            preferences.styleRules.map((rule) => `- ${rule}`),
        ),
        ...section(
            'Sources',
            'A favourite source starts with the benefit of the doubt, but the topic rules still apply. An exempt ' +
                'source is let past the rules its note names.',
            preferences.sourceStances
                .filter(({ stance }) => stance !== 'normal')
                .map(
                    ({ source, stance, note }) => `- **${source}** (${stance})${note === undefined ? '' : `: ${note}`}`,
                ),
        ),
        ...section(
            'Current interests',
            'Narrower or passing interests, each a boost on top of the list above.',
            boosts.map(({ name, description, endsOn, pageCap }) =>
                [
                    `- **${sentence(name)}** ${sentence(description)}`,
                    endsOn === undefined ? 'Ongoing.' : `Until ${endsOn}.`,
                    ...(pageCap === undefined
                        ? []
                        : [`At most ${String(pageCap)} on the page at a time, so score only the best of them high.`]),
                ].join(' '),
            ),
        ),
        ...section(
            'Leave out',
            null,
            preferences.exclusions.map(({ name, description }) => `- **${sentence(name)}** ${description}`),
        ),
    ].join('\n\n');
}

/**
 * The system prompt for a scoring run.
 *
 * @param today - The day of the run, as `2001-06-15`.
 */
export function scoringPrompt(preferences: ScoringPreferences, today: string): string {
    return scoringPromptFor(preferencesDocument(preferences, today), today);
}

/** The system prompt around a preferences document already written, as the prototype's was. */
export function scoringPromptFor(document: string, today: string): string {
    return `${instructions(today)}\n\n<preferences>\n${document}\n</preferences>`;
}
