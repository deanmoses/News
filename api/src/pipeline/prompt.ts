import type { ExampleVerdict, InterestStrength, SourceStance } from '@news/shared';

// The scoring prompt: the Python prototype's, with the reader's preferences written out from the preference rows
// instead of read from one document. Change the wording only with evidence.

/** The preferences the scorer is told, in the order the prompt gives each list. The rows of the preference tables. */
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
    }[];
    exclusions: readonly { name: string; description: string }[];
    styleRules: readonly string[];
    examples: readonly { title: string; verdict: ExampleVerdict; note?: string | undefined }[];
}

/** How the prompt speaks of the reader. */
interface Words {
    they: string;
    them: string;
    their: string;
    theyHave: string;
    theyLeave: string;
    startWant: string;
}

const THEY: Words = {
    they: 'they',
    them: 'them',
    their: 'their',
    theyHave: 'they have',
    theyLeave: 'they leave',
    startWant: 'They want',
};

/** The words for a reader with no text about them. See `opening()`. */
const HE: Words = {
    they: 'he',
    them: 'him',
    their: 'his',
    theyHave: 'he has',
    theyLeave: 'he leaves',
    startWant: 'He wants',
};

function words(about: string | undefined): Words {
    return about === undefined ? HE : THEY;
}

/**
 * What the prompt opens with: the reader in general, then what the text about them says. One with no text is told of
 * in the words the prompt had when it knew one reader, so that nobody's scores move before they have a text, which a
 * trial shows them the effect of. Those words, and all that turns on `about` being there, go once every reader has one.
 */
function opening(about: string | undefined): string {
    if (about === undefined) {
        return `You are the editor of a one-reader newspaper. The reader wants the few pieces most worth his time \
at the top, with everything he would not read left out. \
He has deliberately stepped away from the news for his own peace of mind, so showing him something he \
has asked not to see costs far more than missing something good. When in doubt about an excluded \
topic, leave the item out.`;
    }
    return `You are the editor of a one-reader newspaper. The reader wants the few pieces most worth their time \
at the top, with everything they would not read left out. Showing them something they have asked not to see \
costs far more than missing something good. When in doubt about an excluded topic, leave the item out.

<about-the-reader>
${about}
</about-the-reader>`;
}

/** The instructions before the preferences. */
function instructions(today: string, about: string | undefined): string {
    const { they, them, their } = words(about);
    return `${opening(about)}

You will be given a batch of items, each with a source, date, headline and short summary. That is all \
the reader sees before deciding to click, and it is all you should judge from.

For each item return:
- score: 0-100, how much this reader would want to read it.
    85-100  ${they} would be glad it was at the very top
    70-84   clearly worth ${their} time
    50-69   readable but unremarkable
    0-49    left out
- category: "keep" if the score is 50 or more; otherwise the single best reason it is left out. Use \
"Duplicate" for an item that covers the same story as a better item in the batch. Use "Lower ranked" when the \
only reason is that it is not good enough. Use "Other" when there is a particular reason that no category \
names.
- topic: the one subject area the piece mainly belongs to. Use "Progress" for stories whose point is that \
something in the world got better. Use "AI" for any piece mainly about artificial intelligence, including \
AI applied to another field.
- reason: for kept items, one plain line (at most 14 words) saying what the piece offers ${them}, written \
as a description of the piece, not as praise. If the headline and summary say too little to describe the \
piece, leave the reason empty; never remark on what is missing. For left-out items, one plain line (at most \
14 words) saying why ${they} would pass it over, without repeating the category. For a duplicate, leave it empty.
- duplicate_of: for a duplicate, the id of the better item covering the same story; otherwise empty.

Use the whole range. Most feeds are mostly unremarkable; a score of 85 or more should be rare. \
Judge each item on its own, but if two items in a batch cover the same story, score the weaker one \
45 with category "Duplicate".

Today's date is ${today}.

These are the reader's preferences, in ${their} own terms. The section on what matters most is in priority order: \
when two pieces are equally well made, the one higher on that list scores higher. Later rules win over earlier ones.`;
}

/**
 * The instructions before the preferences for an item asked about alone, which only a trial does. It says nothing of
 * a batch: no spreading scores over what happens to be asked about together, and no duplicates. The scale is tied to
 * what a piece is, so that a score means the same whatever day it is given, and the score is asked for last.
 */
function instructionsAlone(today: string, about: string | undefined): string {
    const { they, them, their, theyHave, theyLeave } = words(about);
    const hope =
        about === undefined
            ? ` A piece need not bring good news: the lack of a \
hopeful angle is never a reason to mark one down, though leading with fear or doom is.`
            : '';
    return `${opening(about)}

You will be given one item: its source, format, date, headline and short summary. That is all \
the reader sees before deciding to click, and it is all you should judge from.

Decide these in order, and return them in this order:
- category: first, whether ${their} preferences leave the item out. If they do, the single best reason. Use \
"Lower ranked" when nothing ${theyHave} asked to leave out applies and the piece is simply not good enough. Use \
"Other" when there is a particular reason that no category names. Otherwise "keep". What ${theyLeave} out is a kind \
of coverage, judged by what the piece is, not by a word in it: a piece is left out when it is that coverage, never \
because the subject comes up in a piece about something else, such as an industry, a recovery or a piece of research.
- topic: the one subject area the piece mainly belongs to. Use "Progress" for stories whose point is that \
something in the world got better. Use "AI" for any piece mainly about artificial intelligence, including \
AI applied to another field.
- reason: for a kept item, one plain line (at most 14 words) saying what the piece offers ${them}, written \
as a description of the piece, not as praise. If the headline and summary say too little to describe the \
piece, leave the reason empty; never remark on what is missing. For a left-out item, one plain line (at most \
14 words) saying why ${they} would pass it over, without repeating the category.
- score: 0-100, how much this reader would want to read it, on the scale below. "keep" goes with 50 or more, \
and any other category with less than 50.

The scale is fixed. This item is scored by itself, and its score will be ranked against scores given to other \
items on other days, so score what the piece is, not how it compares with anything else.
    85-100  ${they} would be glad it was at the very top: squarely on what matters most to ${them}, and by its headline \
and summary a substantial piece. Few pieces are.
    70-84   clearly worth ${their} time: on one of ${their} interests and well made, or outstanding on a subject near them
    50-69   ${they} might read it: on ${their} interests but ordinary, or well made but to one side of them
    30-49   nothing ${theyHave} asked to leave out, but ${they} would pass it over
    0-29    something ${theyHave} asked to leave out; the more plainly it is, the lower
Most pieces in most feeds are unremarkable and belong below 70.${hope}

Today's date is ${today}.

These are the reader's preferences, in ${their} own terms. The section on what matters most is in priority order: \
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
 * @param alone - Whether each item is asked about alone, so that the document ties what it says to the fixed scale
 * and asks for nothing that takes seeing several items at once.
 */
export function preferencesDocument(preferences: ScoringPreferences, today: string, alone = false): string {
    const { they, startWant } = words(preferences.about);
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
        ...section(
            `Pieces ${they} liked`,
            alone ? 'Each is the model of its kind, and would score 85 or more.' : 'Each is the model of its kind.',
            examples('liked'),
        ),
        ...section(`Pieces ${they} did not like`, alone ? 'Each would score below 50.' : null, examples('disliked')),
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
            boosts.map(({ name, description, endsOn, itemCap }) =>
                [
                    `- **${sentence(name)}** ${sentence(description)}`,
                    endsOn === undefined ? 'Ongoing.' : `Until ${endsOn}.`,
                    ...(itemCap === undefined
                        ? []
                        : [
                              alone
                                  ? `${startWant} at most ${String(itemCap)} of these at a time, so only an outstanding one scores 70 or more.`
                                  : `${startWant} at most ${String(itemCap)} of these at a time, so score only the best of them high.`,
                          ]),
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
    return `${instructions(today, preferences.about)}\n\n<preferences>\n${preferencesDocument(preferences, today)}\n</preferences>`;
}

/**
 * The system prompt for scoring one item in a request of its own, which a trial can ask for in place of batches.
 *
 * @param today - The day of the scoring, as `2001-06-15`.
 */
export function scoringPromptAlone(preferences: ScoringPreferences, today: string): string {
    return `${instructionsAlone(today, preferences.about)}\n\n<preferences>\n${preferencesDocument(preferences, today, true)}\n</preferences>`;
}
