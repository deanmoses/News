import { readFileSync } from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { SOURCE_KIND } from '@news/shared';
import * as valibot from 'valibot';
import { scoringPrompt, scoringPromptFor } from '../src/pipeline/prompt.ts';
import {
    BATCH_SIZE,
    type Effort,
    type ItemScore,
    SCORING_MODEL,
    type ScorableItem,
    scoreBatch,
} from '../src/pipeline/score.ts';
import { PREFERENCES_FILE } from '../src/seed/preferences.ts';
import { readJson } from './d1.ts';

// Measures the scoring prompt against the scores the Python prototype gave the same items. A sample of the prototype's
// items is scored twice: with the prompt written from the preference rows (private/preferences.json, which the seed
// loads), and with the prototype's own document (private/preferences.md). The second is the yardstick: it is the
// prototype's prompt run again, so how far it lands from the prototype's scores is how far one run lands from another.
// The prototype's items and scores are private/prototype/items.json and auto_scores.json. Writes nothing. Needs ANTHROPIC_API_KEY, from the environment or .env at the repo's root.
//
// Usage, from api/: node scripts/compare-scores.ts [--items=<count>] [--effort=<level>] [--list] [--singly]
//   --items   how many items to score; 210 unless given. Each 30 costs about a cent across both runs.
//   --effort  low, medium, high, xhigh or max; medium, as the pipeline scores, unless given.
//   --list    also print each item the two runs show or hide differently from the prototype.
//   --singly  instead, measure scoring one item per request against scoring in batches: the prompt from the rows
//             three times, twice in batches and once singly. The two batch runs show how far one run lands from
//             another, which is what the single run's distance is to be read against.

const ROOT = path.resolve(import.meta.dirname, '../..');
/** The lowest score that is shown. */
const KEEP = 50;
/** The categories whose leaks matter most. */
const POLITICS = new Set(['US politics or government', 'Upcoming election']);
/** Dollars per million tokens on the scoring model: input, the prompt when stored and when read back, and output. */
const PRICE = { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 };
/** Requests in flight at once. */
const CONCURRENCY = 4;

const ITEMS = valibot.array(
    valibot.object({
        id: valibot.string(),
        source: valibot.string(),
        kind: valibot.optional(SOURCE_KIND, 'read'),
        date: valibot.string(),
        title: valibot.string(),
        summary: valibot.string(),
    }),
);
const SCORES = valibot.record(
    valibot.string(),
    valibot.object({ score: valibot.number(), category: valibot.string() }),
);

interface Judgment {
    score: number;
    category: string;
}

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const flags = process.argv.slice(2);
const list = flags.includes('--list');
const singly = flags.includes('--singly');
const option = (name: string): string | undefined =>
    flags.find((flag) => flag.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
const count = Number(option('items') ?? 210);
const effort = EFFORTS.find((level) => level === (option('effort') ?? 'medium'));
if (
    !Number.isInteger(count) ||
    count < 1 ||
    effort === undefined ||
    flags.some(
        (flag) =>
            !['--list', '--singly'].includes(flag) && !flag.startsWith('--items=') && !flag.startsWith('--effort='),
    )
) {
    throw new Error('Usage: node scripts/compare-scores.ts [--items=<count>] [--effort=<level>] [--list] [--singly]');
}

try {
    process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
    // No .env: the key comes from the environment.
}

const prototype = valibot.parse(SCORES, readJson('private/prototype/auto_scores.json'));
// Ids are hashes of links, so the first of them in order are a fair sample, and the same one every run.
const items: ScorableItem[] = valibot
    .parse(ITEMS, readJson('private/prototype/items.json'))
    .filter((item) => Object.hasOwn(prototype, item.id))
    .toSorted((a, b) => a.id.localeCompare(b.id))
    .slice(0, count)
    .map(({ date, ...item }) => ({ ...item, publishedOn: date }));
const titles = new Map(items.map((item) => [item.id, `${item.source}: ${item.title.slice(0, 70)}`]));

const today = new Date().toISOString().slice(0, 10);
const client = new Anthropic();
const NOTHING = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
let tokens = { ...NOTHING };

/** What the requests since the last call used and cost, in a line. Starts the count again. */
function spent(): string {
    const cost =
        (tokens.input * PRICE.input +
            tokens.cacheWrite * PRICE.cacheWrite +
            tokens.cacheRead * PRICE.cacheRead +
            tokens.output * PRICE.output) /
        1_000_000;
    const line =
        `${String(tokens.input)} input, ${String(tokens.cacheWrite)} stored, ${String(tokens.cacheRead)} read back ` +
        `and ${String(tokens.output)} output tokens, about ${cost.toFixed(3)} dollars`;
    tokens = { ...NOTHING };
    return line;
}

/** Scores the sample with one prompt, `size` items to a request. */
async function run(system: string, size = BATCH_SIZE): Promise<Map<string, Judgment>> {
    const batches: ScorableItem[][] = [];
    for (let start = 0; start < items.length; start += size) {
        batches.push(items.slice(start, start + size));
    }
    const scores: ItemScore[] = [];
    // The first request alone, so that it has stored the prompt before the rest ask for it.
    for (let start = 0; start < batches.length; start += start === 0 ? 1 : CONCURRENCY) {
        const results = await Promise.all(
            batches
                .slice(start, start + (start === 0 ? 1 : CONCURRENCY))
                .map(async (batch) => scoreBatch(client, system, batch, SCORING_MODEL, effort)),
        );
        for (const result of results) {
            if (result.stopped !== null) {
                console.log(`  a request was left unscored: ${result.stopped}`);
            }
            scores.push(...result.scores);
            tokens = {
                input: tokens.input + result.inputTokens,
                cacheWrite: tokens.cacheWrite + result.cacheWriteTokens,
                cacheRead: tokens.cacheRead + result.cacheReadTokens,
                output: tokens.output + result.outputTokens,
            };
        }
    }
    return new Map(scores.map((score) => [score.id, score]));
}

/** Each value's rank, ties sharing the mean of the ranks they span. */
function ranks(values: readonly number[]): number[] {
    const order = values.map((value, index) => ({ value, index })).toSorted((a, b) => a.value - b.value);
    const result = values.map(() => 0);
    for (let start = 0; start < order.length;) {
        let end = start;
        while (order[end + 1]?.value === order[start]?.value) {
            end++;
        }
        for (let at = start; at <= end; at++) {
            result[order[at]?.index ?? 0] = (start + end) / 2;
        }
        start = end + 1;
    }
    return result;
}

/** Spearman's rank correlation. */
function rankCorrelation(a: readonly number[], b: readonly number[]): number {
    const [ra, rb] = [ranks(a), ranks(b)];
    const mean = (a.length - 1) / 2;
    let [cov, va, vb] = [0, 0, 0];
    for (const [index, rank] of ra.entries()) {
        const other = rb[index] ?? 0;
        cov += (rank - mean) * (other - mean);
        va += (rank - mean) ** 2;
        vb += (other - mean) ** 2;
    }
    return cov / Math.sqrt(va * vb);
}

function topTen(scores: ReadonlyMap<string, Judgment>, ids: readonly string[]): Set<string> {
    return new Set(ids.toSorted((a, b) => (scores.get(b)?.score ?? 0) - (scores.get(a)?.score ?? 0)).slice(0, 10));
}

/** Prints how far `scores` are from `reference`, over the items both scored. */
function report(name: string, scores: ReadonlyMap<string, Judgment>, reference: ReadonlyMap<string, Judgment>): void {
    const ids = [...scores.keys()].filter((id) => reference.has(id));
    const pairs = ids.map((id) => ({ id, mine: scores.get(id)?.score ?? 0, theirs: reference.get(id)?.score ?? 0 }));
    const flips = pairs.filter(({ mine, theirs }) => mine >= KEEP !== theirs >= KEEP);
    const leaks = flips.filter(({ id, mine }) => mine >= KEEP && POLITICS.has(reference.get(id)?.category ?? ''));
    const shared = [...topTen(scores, ids)].filter((id) => topTen(reference, ids).has(id)).length;
    const gap = pairs.reduce((sum, { mine, theirs }) => sum + Math.abs(mine - theirs), 0) / pairs.length;

    console.log(`\n${name}: ${String(ids.length)} items`);
    console.log(`  same show-or-hide decision: ${((100 * (ids.length - flips.length)) / ids.length).toFixed(0)}%`);
    console.log(`  shown here, hidden there: ${String(flips.filter(({ mine }) => mine >= KEEP).length)}`);
    console.log(`  hidden here, shown there: ${String(flips.filter(({ mine }) => mine < KEEP).length)}`);
    console.log(`  politics shown here that was hidden there: ${String(leaks.length)}`);
    console.log(
        `  rank correlation: ${rankCorrelation(
            pairs.map(({ mine }) => mine),
            pairs.map(({ theirs }) => theirs),
        ).toFixed(2)}`,
    );
    console.log(`  top ten in common: ${String(shared)}`);
    console.log(`  mean gap in score: ${gap.toFixed(1)}`);
    if (list) {
        for (const { id, mine, theirs } of flips.toSorted((a, b) => b.mine - b.theirs - (a.mine - a.theirs))) {
            console.log(
                `    ${String(mine).padStart(3)} here, ${String(theirs).padStart(3)} there  ${titles.get(id) ?? id}`,
            );
        }
    }
}

const preferences = valibot.parse(PREFERENCES_FILE, readJson('private/preferences.json'));
const reference = new Map(Object.entries(prototype));
if (singly) {
    console.log(`Scoring ${String(items.length)} items three times on ${SCORING_MODEL} at ${effort} effort`);
    const system = scoringPrompt(preferences, today);
    const batched = await run(system);
    console.log(`In batches of ${String(BATCH_SIZE)}: ${spent()}`);
    const again = await run(system);
    console.log(`In batches again: ${spent()}`);
    const alone = await run(system, 1);
    console.log(`One at a time: ${spent()}`);

    report('Batches again, against batches', again, batched);
    report('One at a time, against batches', alone, batched);
    report('Batches, against the prototype', batched, reference);
    report('One at a time, against the prototype', alone, reference);
} else {
    console.log(`Scoring ${String(items.length)} items twice on ${SCORING_MODEL} at ${effort} effort`);
    const document = readFileSync(path.join(ROOT, 'private/preferences.md'), 'utf8');
    const fromRows = await run(scoringPrompt(preferences, today));
    const fromDocument = await run(scoringPromptFor(document, today));

    report('Prompt from the rows, against the prototype', fromRows, reference);
    report("The prototype's document again, against the prototype", fromDocument, reference);
    report("Prompt from the rows, against the prototype's document again", fromRows, fromDocument);
    console.log(`\n${spent()}`);
}
