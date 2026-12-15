import type { ExampleVerdict } from '@news/shared';
import * as valibot from 'valibot';
import type { ScoringPreferences } from './prompt';
import { type Judge, TOPICS, judgment } from './score';

// How a reader with no text about them is scored: in the words the prompt had when it knew one reader, whom it speaks
// of, so that nobody's scores move before they accept a trial of such a text. Nothing here is for anyone else, and
// nothing here is to be improved: the file goes once every reader has a text.

/**
 * The instructions before the preferences. The scale is tied to what a piece is, so that a score means the same
 * whatever day it is given, and the score is asked for last.
 */
function instructions(today: string): string {
    return `You are the editor of a one-reader newspaper. The reader wants the few pieces most worth his time \
at the top, with everything he would not read left out. \
He has deliberately stepped away from the news for his own peace of mind, so showing him something he \
has asked not to see costs far more than missing something good. When in doubt about an excluded \
topic, leave the item out.

You will be given one item: its source, format, date, headline and short summary. That is all \
the reader sees before deciding to click, and it is all you should judge from.

Decide these in order, and return them in this order:
- category: first, whether his preferences leave the item out. If they do, the single best reason. Use \
"Lower ranked" when nothing he has asked to leave out applies and the piece is simply not good enough. Use \
"Other" when there is a particular reason that no category names. Otherwise "keep". What he leaves out is a kind \
of coverage, judged by what the piece is, not by a word in it: a piece is left out when it is that coverage, never \
because the subject comes up in a piece about something else, such as an industry, a recovery or a piece of research.
- topic: the one subject area the piece mainly belongs to. Use "Progress" for stories whose point is that \
something in the world got better. Use "AI" for any piece mainly about artificial intelligence, including \
AI applied to another field.
- reason: for a kept item, one plain line (at most 14 words) saying what the piece offers him, written \
as a description of the piece, not as praise. If the headline and summary say too little to describe the \
piece, leave the reason empty; never remark on what is missing. For a left-out item, one plain line (at most \
14 words) saying why he would pass it over, without repeating the category.
- score: 0-100, how much this reader would want to read it, on the scale below. "keep" goes with 50 or more, \
and any other category with less than 50.

The scale is fixed. This item is scored by itself, and its score will be ranked against scores given to other \
items on other days, so score what the piece is, not how it compares with anything else.
    85-100  he would be glad it was at the very top: squarely on what matters most to him, and by its headline \
and summary a substantial piece. Few pieces are.
    70-84   clearly worth his time: on one of his interests and well made, or outstanding on a subject near them
    50-69   he might read it: on his interests but ordinary, or well made but to one side of them
    30-49   nothing he has asked to leave out, but he would pass it over
    0-29    something he has asked to leave out; the more plainly it is, the lower
Most pieces in most feeds are unremarkable and belong below 70. A piece need not bring good news: the lack of a \
hopeful angle is never a reason to mark one down, though leading with fear or doom is.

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
        ...section(`Pieces he liked`, 'Each is the model of its kind, and would score 85 or more.', examples('liked')),
        ...section(`Pieces he did not like`, 'Each would score below 50.', examples('disliked')),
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
                              `He wants at most ${String(itemCap)} of these at a time, so only an outstanding one scores 70 or more.`,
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
 * The system prompt.
 *
 * @param today - The day of the scoring, as `2001-06-15`.
 */
export function formerPrompt(preferences: ScoringPreferences, today: string): string {
    return `${instructions(today)}\n\n<preferences>\n${preferencesDocument(preferences, today)}\n</preferences>`;
}

/** `keep`, or why an item is left out. */
const CATEGORIES = [
    'keep',
    'US politics or government',
    'Upcoming election',
    'Routine foreign politics',
    'Specialist or developer-only',
    'Daily briefing or same-week reaction',
    'Round-up or anthology',
    'Entertainment or pop culture',
    'Opinion or column',
    'Markets and finance',
    'Crime or violence',
    'Fluff, promo or housekeeping',
    'Alarmist or bad-news framing',
    'Newsletter teaser',
    'Lower ranked',
    'Other',
] as const;

/**
 * What the API is told to answer with. The score comes last, so that the model has said whether the item is left out,
 * and what it offers, before it puts a number on it.
 */
const SCHEMA = {
    type: 'object',
    properties: {
        category: { type: 'string', enum: CATEGORIES },
        topic: { type: 'string', enum: TOPICS },
        reason: { type: 'string' },
        score: { type: 'integer' },
    },
    required: ['category', 'topic', 'reason', 'score'],
    additionalProperties: false,
};

const ANSWER = valibot.object({
    category: valibot.picklist(CATEGORIES),
    topic: valibot.picklist(TOPICS),
    reason: valibot.string(),
    score: valibot.pipe(valibot.number(), valibot.integer()),
});

/** Judges an item by the former prompt, asked once. */
export function formerJudge(preferences: ScoringPreferences, today: string): Judge {
    return {
        system: formerPrompt(preferences, today),
        schema: SCHEMA,
        askings: 1,
        read: (answer) => {
            const said = valibot.safeParse(ANSWER, answer);
            return said.success ? judgment({ ...said.output, form: null, likes: null, dislikes: null }) : null;
        },
    };
}
