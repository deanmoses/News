import { type Settings, TRIAL_PROPOSAL, type TrialBody, type TrialProposal } from '@news/shared';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { Refused } from '../settings/changes';
import { exampleOf } from '../settings/lists';
import { readSettings } from '../settings/read';
import { type Scorable, scoringPreferences } from '../settings/scoring';

// What a trial proposes: the text about the reader, and any of the four lists of preferences, each as the whole list it
// would be. A row that names an
// id is that row of the live list, one that names none is new, and a live row the list leaves out is removed.

/** Refuses a proposed list that names a row twice, or one the live list does not have. */
function refuseStrangers(
    kind: string,
    rows: readonly { id?: number | undefined }[],
    live: readonly { id: number }[],
): void {
    const named = rows.flatMap(({ id }) => (id === undefined ? [] : [id]));
    const stranger = named.find((id) => live.every((row) => row.id !== id));
    if (stranger !== undefined) {
        throw new Refused(400, `No ${kind} has the id ${String(stranger)}`);
    }
    if (new Set(named).size !== named.length) {
        throw new Refused(400, `A proposed ${kind} names a row twice`);
    }
}

/** Refuses a proposed list in which two rows have one name, as the list's own operations do. */
function refuseSharedNames(kind: string, rows: readonly { name: string }[]): void {
    if (new Set(rows.map(({ name }) => name)).size !== rows.length) {
        throw new Refused(409, `Two proposed ${kind}s have one name`);
    }
}

/** `rows` with what the live row of the same id has of each field they leave out. */
function filled<Row extends { id?: number | undefined }, Live extends { id: number }>(
    rows: readonly Row[],
    live: readonly Live[],
): (Row | (Live & Row))[] {
    return rows.map((row) => {
        const kept = live.find(({ id }) => id === row.id);
        return kept === undefined ? row : { ...kept, ...row };
    });
}

/**
 * `body` as a trial keeps it, or the refusal that says what is wrong with it. A row that stays keeps what it has of any
 * field it leaves out. An example that is new takes the title of the item it is when it gives none; one that is a row
 * cannot become another item.
 */
export async function proposalOf(database: Orm, live: Settings, body: Omit<TrialBody, 'note'>): Promise<TrialProposal> {
    const { about, interests, exclusions, styleRules, examples } = body;
    if (interests !== undefined) {
        refuseStrangers('interest', interests, live.interests);
        refuseSharedNames('interest', interests);
    }
    if (exclusions !== undefined) {
        refuseStrangers('exclusion', exclusions, live.exclusions);
        refuseSharedNames('exclusion', exclusions);
    }
    if (styleRules !== undefined) {
        refuseStrangers('style rule', styleRules, live.styleRules);
    }
    if (examples !== undefined) {
        refuseStrangers('example', examples, live.examples);
    }
    const titled = await Promise.all(
        (examples ?? []).map(async (example) => {
            const row = live.examples.find(({ id }) => id === example.id);
            if (row === undefined) {
                const { title, itemId } = await exampleOf(database, {
                    title: example.title,
                    itemId: example.itemId ?? undefined,
                });
                return { ...example, title, itemId };
            }
            const itemId = example.itemId ?? row.itemId;
            if (itemId !== row.itemId) {
                throw new Refused(400, 'An example cannot become another item');
            }
            return { ...row, ...example, itemId };
        }),
    );
    return valibot.parse(TRIAL_PROPOSAL, {
        ...(about === undefined ? {} : { about }),
        ...(interests === undefined ? {} : { interests: filled(interests, live.interests) }),
        ...(exclusions === undefined ? {} : { exclusions: filled(exclusions, live.exclusions) }),
        ...(styleRules === undefined ? {} : { styleRules }),
        ...(examples === undefined ? {} : { examples: titled }),
    });
}

/** What a proposed list would change of the live one, each row by what it is called. */
interface ListChanges {
    added: string[];
    removed: string[];
    /** The rows that stay and would differ, each with the fields that would. */
    changed: { row: string; fields: string[] }[];
    /** Whether the rows that stay would be in another order. */
    reordered: boolean;
}

/** What `rows` would change of `live`, a row being called what `nameOf` says; null when it would change nothing. */
function listChanges<Row extends { id?: number | undefined }>(
    rows: readonly Row[],
    live: readonly (Row & { id: number })[],
    nameOf: (row: Row) => string,
): ListChanges | null {
    const kept = new Map(rows.flatMap((row) => (row.id === undefined ? [] : [[row.id, row] as const])));
    const stays = live.filter(({ id }) => kept.has(id));
    const changed = stays.flatMap((was) => {
        const before = new Map(Object.entries(was));
        const fields = Object.entries(kept.get(was.id) ?? {})
            .filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(before.get(field)))
            .map(([field]) => field);
        return fields.length === 0 ? [] : [{ row: nameOf(was), fields }];
    });
    const changes = {
        added: rows.filter(({ id }) => id === undefined).map(nameOf),
        removed: live.filter(({ id }) => !kept.has(id)).map(nameOf),
        changed,
        reordered: kept.keys().some((id, place) => id !== stays[place]?.id),
    };
    const isSame = changes.added.length + changes.removed.length + changes.changed.length === 0 && !changes.reordered;
    return isSame ? null : changes;
}

/** What a proposal would change of the preferences: the text about the reader, and each list it changes. */
export interface ProposalChanges {
    about?: 'added' | 'changed' | 'removed';
    interests?: ListChanges;
    exclusions?: ListChanges;
    styleRules?: ListChanges;
    examples?: ListChanges;
}

/** What a proposed text about the reader does to the live one; undefined is a proposal that says nothing of it. */
function aboutChange(live: string | null, about: string | null | undefined): Pick<ProposalChanges, 'about'> {
    if (about === undefined || about === live) {
        return {};
    }
    if (about === null) {
        return { about: 'removed' };
    }
    return { about: live === null ? 'added' : 'changed' };
}

/** What `proposal` would change of `live`, and nothing of what it leaves as it is. */
export function changesOf(live: Settings, proposal: TrialProposal): ProposalChanges {
    const named = ({ name }: { name: string }): string => name;
    const interests = listChanges(proposal.interests ?? live.interests, live.interests, named);
    const exclusions = listChanges(proposal.exclusions ?? live.exclusions, live.exclusions, named);
    const styleRules = listChanges(proposal.styleRules ?? live.styleRules, live.styleRules, ({ body }) => body);
    const examples = listChanges(proposal.examples ?? live.examples, live.examples, ({ title }) => title);
    return {
        ...aboutChange(live.about, proposal.about),
        ...(interests === null ? {} : { interests }),
        ...(exclusions === null ? {} : { exclusions }),
        ...(styleRules === null ? {} : { styleRules }),
        ...(examples === null ? {} : { examples }),
    };
}

/** What the scorer would be told of were `proposal` made: what it proposes, and what is live where it says nothing. */
function proposed(live: Settings, proposal: TrialProposal): Scorable {
    return {
        sources: live.sources,
        about: proposal.about === undefined ? live.about : proposal.about,
        interests: proposal.interests ?? live.interests,
        exclusions: proposal.exclusions ?? live.exclusions,
        styleRules: proposal.styleRules ?? live.styleRules,
        examples: proposal.examples ?? live.examples,
    };
}

/** Whose the trial is and their settings as it would have them; null when there is no such trial. */
export async function underTrial(
    database: Orm,
    trialId: number,
): Promise<{ reader: string; settings: Scorable } | null> {
    const { trial } = schema;
    const row = await database
        .select({ reader: trial.username, proposal: trial.proposal })
        .from(trial)
        .where(eq(trial.id, trialId))
        .get();
    if (row === undefined) {
        return null;
    }
    const proposal = valibot.parse(valibot.pipe(valibot.string(), valibot.parseJson(), TRIAL_PROPOSAL), row.proposal);
    return { reader: row.reader, settings: proposed(await readSettings(database, row.reader), proposal) };
}

/**
 * What a trial holds the preferences to have been when it started: the text about the reader, the four lists, and each stance the scorer is told.
 * A trial whose preferences have since changed is one whose scores are no longer those of its proposal.
 */
export function basis(live: Settings): string {
    const { about, interests, exclusions, styleRules, examples } = live;
    return JSON.stringify({
        ...(about === null ? {} : { about }),
        interests,
        exclusions,
        styleRules,
        examples,
        stances: scoringPreferences(live).sourceStances,
    });
}
