import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { API, type Compared, FAILURE, SETTINGS, TRIAL, type Trial } from '@news/shared';
import * as valibot from 'valibot';
import { LOCAL_WORKER } from './local.ts';

// Tries a change to the preferences before it is made (deanmoses/News#96), from a terminal or a coding session. It
// talks to the deployed site, or with --local to this checkout's local Worker, as `Authorization: Bearer $NEWS_TOKEN`:
// an access token that scripts/token.ts makes, in the environment or in the root's .env. A session whose network adds
// the token itself needs none.
//
// What it prints holds the user's items and preferences. Leave it in the terminal: the one file it writes is the
// settings, and only under private/, which git ignores.
//
// Usage: node scripts/trial.ts settings <file>   write the preferences as they are, to edit into a
// proposal
//        node scripts/trial.ts <file> --note=<why>   start a trial of the proposal in <file>, wait, and print what it would change
//        node scripts/trial.ts show              print the trial as it stands
//        node scripts/trial.ts accept            make its proposal the preferences and its scores the live ones
//        node scripts/trial.ts reject            remove it
//   --local   this checkout's local Worker, in place of the deployed site.
//
// A proposal is a JSON object with any of `about`, the text about the user, and `likes` and
// `dislikes`, each the whole list as it would be: a row with an `id` is that row, one without is new, one left out is removed. A row that stays keeps
// what it has of a field it leaves out. It may hold the `note`, which a trial needs, in place of --note.

const USAGE = `Usage: node scripts/trial.ts settings <file under private/>
       node scripts/trial.ts <file> --note=<why>
       node scripts/trial.ts show | accept | reject
Add --local for this checkout's local Worker.`;

const SITE = 'https://news.deanmoses.com';
const ROOT = path.resolve(import.meta.dirname, '../..');
const PRIVATE = path.join(ROOT, 'private');
/** How often a trial that is scoring is asked about, and for how long before giving up on it. */
const ASK_EVERY_MS = 5000;
const GIVE_UP_MS = 60 * 60 * 1000;

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        local: { type: 'boolean', default: false },
        note: { type: 'string' },
    },
});
const [first = '', second, ...rest] = positionals;
const origin = values.local ? LOCAL_WORKER : SITE;

/** The access token: the environment's, or the one the root's .env holds. */
function token(): string | undefined {
    const env = path.join(ROOT, '.env');
    const held = existsSync(env)
        ? /^NEWS_TOKEN=(?<token>.+)$/mv.exec(readFileSync(env, 'utf8'))?.groups?.['token']
        : undefined;
    return process.env['NEWS_TOKEN'] ?? held;
}

/**
 * Asks the site, and answers what it said as JSON, or null for an answer with no body. A refusal is thrown as its
 * message.
 */
async function ask(method: string, at: string, body?: unknown): Promise<unknown> {
    const bearer = token();
    const response = await fetch(new URL(at, origin), {
        method,
        headers: {
            ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) {
        const failure = valibot.safeParse(valibot.pipe(valibot.string(), valibot.parseJson(), FAILURE), text);
        const said = failure.success ? failure.output.errorMessage : text.slice(0, 200);
        const hint = response.status === 401 ? '. Set NEWS_TOKEN to an access token (npm run token)' : '';
        throw new Error(`${method} ${at} was refused (${String(response.status)}): ${said}${hint}`);
    }
    return text === '' ? null : JSON.parse(text);
}

/** A day as the reading view writes it: "Dec 7". */
function day(isoDay: string): string {
    return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
    });
}

function lines(heading: string, items: readonly Compared[], why: (item: Compared) => string): string[] {
    if (items.length === 0) {
        return [];
    }
    return [
        '',
        `${heading} (${String(items.length)}):`,
        ...items.flatMap((item) => [
            `  ${String(item.now.score).padStart(3)} -> ${String(item.trial.score).padStart(3)}  ${item.title} (${item.source}, ${day(item.publishedOn)})`,
            ...(why(item) === '' ? [] : [`              ${why(item)}`]),
        ]),
    ];
}

/** The trial as text: how it stands and, once scored, what it would change, with each item's score now and under it. */
function described(trial: Trial): string {
    const head = [
        `Trial ${String(trial.id)}: ${trial.state}${trial.note === null ? '' : `. ${trial.note}`}`,
        ...(trial.error === null ? [] : [`It failed: ${trial.error}`]),
        ...(trial.scored === null
            ? []
            : [`Scored ${String(trial.scored)} of ${String(trial.scored + (trial.unscored ?? 0))} stories.`]),
        ...trial.stopped.map((reason) => `A request scored nothing: ${reason}`),
    ];
    if (trial.comparison === null) {
        return head.join('\n');
    }
    const { madeCut, nowLeftOut, noLongerLeftOut, movedUp, movedDown } = trial.comparison;
    const left = (item: Compared): string =>
        [item.trial.category, item.trial.reason].filter((part) => part !== '').join(': ');
    const back = (item: Compared): string =>
        [`was ${item.now.category}`, item.trial.reason].filter((part) => part !== '').join(': ');
    return [
        ...head,
        `Made the cut: ${String(madeCut.now)} now, ${String(madeCut.trial)} under the trial.`,
        // The trial's page lists the same four, under the same headings.
        ...lines('Now Left Out', nowLeftOut, left),
        ...lines('No Longer Left Out', noLongerLeftOut, back),
        ...lines('Most Moved Up', movedUp, (item) => item.trial.reason),
        ...lines('Most Moved Down', movedDown, (item) => item.trial.reason),
        '',
        `See it: ${origin}/trial/${String(trial.id)}`,
        'Then: npm run trial --workspace api -- accept, or reject',
    ].join('\n');
}

/** A file named from where the command was typed: npm runs a script from its package's folder. */
function named(file: string): string {
    return path.resolve(process.env['INIT_CWD'] ?? process.cwd(), file);
}

async function current(): Promise<Trial> {
    return valibot.parse(TRIAL, await ask('GET', API.trial));
}

if (first === 'settings' && second !== undefined && rest.length === 0) {
    const file = named(second);
    if (path.relative(PRIVATE, file).startsWith('..')) {
        throw new Error('The settings are personal: write them to a file under private/, which git ignores');
    }
    const { about, likes, dislikes } = valibot.parse(SETTINGS, await ask('GET', API.settings));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ about, likes, dislikes }, null, 4)}\n`);
    console.log(`Wrote the preferences to ${file}`);
} else if (first === 'show' && second === undefined) {
    console.log(described(await current()));
} else if (first === 'accept' && second === undefined) {
    await ask('POST', API.trialAccept);
    console.log('Accepted: the proposal is now the preferences, and the reading view is the one the trial showed');
} else if (first === 'reject' && second === undefined) {
    await ask('DELETE', API.trial);
    console.log('Rejected: the trial is gone and nothing changed');
} else if (first !== '' && second === undefined) {
    const proposal = valibot.parse(
        valibot.looseObject({ note: valibot.optional(valibot.string()) }),
        JSON.parse(readFileSync(named(first), 'utf8')),
    );
    const note = values.note ?? proposal.note ?? '';
    if (note.trim() === '') {
        throw new Error("Say what is being tried, in a few words, with --note='<why>': the trial's page shows it");
    }
    let trial = valibot.parse(TRIAL, await ask('POST', API.trial, { ...proposal, note }));
    console.log(`Trial ${String(trial.id)} is scoring. This takes up to a quarter of an hour.`);
    const started = Date.now();
    while (trial.state === 'scoring' && Date.now() - started < GIVE_UP_MS) {
        await wait(ASK_EVERY_MS);
        trial = await current();
    }
    console.log(described(trial));
    if (trial.state !== 'ready') {
        process.exitCode = 1;
    }
} else {
    throw new Error(USAGE);
}
