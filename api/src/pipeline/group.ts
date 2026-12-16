import type Anthropic from '@anthropic-ai/sdk';
import * as valibot from 'valibot';
import { type ScorableItem, SCORING_MODEL, listing } from './score';

// Asks the model which of the items that made the cut repeat one another: one request for the whole list, answered as
// JSON the API holds to a schema. docs/scoring-evidence.md says what was tried before this prompt and this shape were chosen.

/** How much of a summary the model is shown: enough to tell what a piece is about. */
const SUMMARY_SHOWN = 200;

/**
 * Change it only with evidence, as the scoring prompt. It names the two kinds of repeat because a prompt that named
 * only the second missed some of the first and, one run in two, grouped pieces that merely share a subject.
 */
export const GROUPING_PROMPT = `You are helping lay out a one-reader newspaper. The reader does not want to be shown \
the same thing twice.

You will get a list of items (id, source, format, date, headline, summary). Return groups of items that repeat \
one another, of two kinds:

- "same piece": one piece of work that appears more than once. A publisher often carries an essay in its \
magazine's feed and again in its newsletter's feed under a different headline, or posts an episode and its \
transcript separately. Sources whose names share a publisher are the usual place to find these, and the \
headlines and summaries may share few words.
- "same event": pieces from different outlets about one event, announcement, discovery, study, release or \
decision, such as three outlets covering one telescope's first images, and a video about those same images.

Sharing a topic is not enough. Two different pieces about housing policy, two unrelated AI results, or an \
explainer and a news report on different developments in one field are not a group. Two instalments or \
episodes of one series, and two different clips of one interview, are not a group. When unsure, leave the \
items ungrouped: a missed group costs little, but a wrong one hides something the reader wanted.

Only return groups with two or more items. Each item may appear in at most one group. Give each group a \
short plain label.`;

const KINDS = ['same piece', 'same event'] as const;

/** What the API is told to answer with. The kind is asked for because naming it is how the model finds both. */
const ANSWER_SCHEMA = {
    type: 'object',
    properties: {
        groups: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    story: { type: 'string' },
                    kind: { type: 'string', enum: KINDS },
                    ids: { type: 'array', items: { type: 'string' } },
                },
                required: ['story', 'kind', 'ids'],
                additionalProperties: false,
            },
        },
    },
    required: ['groups'],
    additionalProperties: false,
};

const ANSWER = valibot.object({
    groups: valibot.array(valibot.object({ story: valibot.string(), ids: valibot.array(valibot.string()) })),
});

/** Items the model says repeat one another. */
interface Group {
    /** A short plain name for what they share. */
    label: string;
    ids: string[];
}

/** The model's groups, and what the request used. */
export interface GroupsResult {
    groups: Group[];
    /** Why there are no groups to go by, when the answer cannot be trusted or the model did not finish. */
    stopped: string | null;
    inputTokens: number;
    outputTokens: number;
}

/**
 * The groups among `items`. An answer cut short, declined or of the wrong shape gives none. A group of fewer than two,
 * which the prompt forbids, is passed over; but an answer with more of those than real ones gives none either, since one
 * seen with 88 of them was wrong in half of its real ones too.
 */
export async function askGroups(
    client: Pick<Anthropic, 'messages'>,
    items: readonly ScorableItem[],
    model: string = SCORING_MODEL,
): Promise<GroupsResult> {
    const shown = items.map((item) => listing({ ...item, summary: item.summary.slice(0, SUMMARY_SHOWN) }));
    const response = await client.messages.create({
        model,
        max_tokens: 16_000,
        system: GROUPING_PROMPT,
        messages: [{ role: 'user', content: `Here are ${String(items.length)} items.\n\n${shown.join('\n\n')}` }],
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
    });
    const usage = { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
    if (response.stop_reason !== 'end_turn') {
        return { groups: [], stopped: response.stop_reason ?? 'no stop reason', ...usage };
    }
    const text = response.content.find((block) => block.type === 'text')?.text;
    const answer = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), ANSWER), text);
    if (!answer.success) {
        return { groups: [], stopped: 'an answer that does not fit the schema', ...usage };
    }

    const wanted = new Set(items.map((item) => item.id));
    const taken = new Set<string>();
    const groups: Group[] = [];
    let tooSmall = 0;
    for (const { story, ids } of answer.output.groups) {
        // An id that was not sent is dropped, and an item stays in the first group that names it.
        const members = [...new Set(ids)].filter((id) => wanted.has(id) && !taken.has(id));
        if (members.length < 2 || story.trim() === '') {
            tooSmall += 1;
            continue;
        }
        for (const id of members) {
            taken.add(id);
        }
        groups.push({ label: story.trim(), ids: members });
    }
    if (tooSmall > groups.length) {
        return { groups: [], stopped: 'an answer where most groups have fewer than two stories', ...usage };
    }
    return { groups, stopped: null, ...usage };
}
