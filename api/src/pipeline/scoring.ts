import type { WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import type Anthropic from '@anthropic-ai/sdk';
import type { SourceKind } from '@news/shared';
import { type SQL, and, asc, count, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { readers } from '../settings/feeds';
import { scoringVersion } from '../settings/version';
import { seenSince } from './cut';
import { faultOf, isRefusal } from './fault';
import { pooled } from './pool';
import { type ScoringPreferences, preferencesFor } from './prompt';
import { scoreOf } from './scores';
import { type ItemScore, type Judge, SCORING_MODEL, type Usage, judgeFor, scoreItem, total } from './score';

/** Items asked about at once. */
const AT_ONCE = 8;

/** The reason an item is left out when the model would not judge it. */
const UNSCORABLE = 'Could not be scored';

/** What a run's scoring did. */
export interface ScoringOutcome extends Usage {
    scored: number;
    /** Items the run meant to score and did not, which the next run tries again if they have no score. */
    unscored: number;
    /** Why each item the model would not judge was not, and each different fault that kept one from being scored. */
    stopped: string[];
}

/** Which items that have a score are scored again, and whose scores those are. */
export interface Rescore {
    reader: string;
    /** The names of sources whose items are all scored again, as after a change to their stance. */
    sources?: readonly string[] | undefined;
    /**
     * Whether the whole reading view is scored again, as after a change to the text about the reader, a like or a
     * dislike: every item young enough to make the cut that they have not closed, the ones left out included, since the
     * change may bring one in.
     */
    readingView?: boolean | undefined;
    /** The ids of items scored again, as those that a change to one like or dislike bears on. */
    items?: readonly string[] | undefined;
}

/** The items `rescore` names, as a condition on `item` joined to `source`. */
export function rescored(
    { reader, sources = [], readingView = false, items = [] }: Rescore,
    now: Date,
): SQL | undefined {
    const { item, source } = schema;
    const isOpen = sql`NOT EXISTS (
        SELECT 1 FROM item_state closed WHERE closed.item_id = ${item.id} AND closed.username = ${reader}
    )`;
    return or(
        inArray(source.name, [...sources]),
        // One value however many there are, since D1 takes a hundred in a statement.
        items.length === 0 ? undefined : sql`${item.id} IN (SELECT value FROM json_each(${JSON.stringify(items)}))`,
        readingView ? and(gte(item.createdAt, seenSince(now)), isOpen) : undefined,
    );
}

/** What scoring an item costs in US cents, rounded up from what runs in December 2026 used. */
const CENTS_PER_ITEM = 0.027;

/** About what scoring `items` items costs, in whole US cents. */
export function centsFor(items: number): number {
    return Math.ceil(items * CENTS_PER_ITEM);
}

/** How many items `rescore` would score again, so that what it costs can be said before it is asked for. */
export async function countRescored(database: Orm, rescore: Rescore, now: Date): Promise<number> {
    const { item, source } = schema;
    const counted = await database
        .select({ items: count() })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .where(rescored(rescore, now) ?? sql`false`)
        .get();
    return counted?.items ?? 0;
}

/** The ids of the items `condition` picks, which is on `item` joined to its source and score. */
export async function idsOf(database: Orm, condition: SQL | undefined): Promise<string[]> {
    const { item, score, source } = schema;
    const rows = await database
        .select({ id: item.id })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(score, scoreOf())
        .where(condition)
        .orderBy(asc(item.id))
        .all();
    return rows.map(({ id }) => id);
}

/**
 * The items a run scores: every one that has no score, and one that has only when `rescore` names it, as after a change
 * to the preferences that bears on it. Otherwise what the reading view shows holds still.
 *
 * @param now - The moment of the run.
 */
async function toScore(database: Orm, now: Date, rescore?: Rescore): Promise<string[]> {
    return idsOf(database, or(isNull(schema.score.itemId), rescore && rescored(rescore, now)));
}

/**
 * What scoring goes by, decided once as it starts so that every item is judged alike. It is plain data, since a
 * Workflow keeps what its steps answer.
 */
export interface Plan {
    /** The items to score. */
    ids: string[];
    preferences: ScoringPreferences;
    /** The moment of the scoring, as an ISO timestamp. */
    now: string;
}

/** Stores an item's judgment over any it had. */
export type Store = (judged: ItemScore) => Promise<unknown>;

/** What scoring one item did. */
interface Scored {
    title: string;
    /** Why the model would not judge it; null when it did. */
    stopped: string | null;
    usage: Usage;
}

/** Runs `work`, which is named for what it does. A Workflow makes a step of it, which is tried again when it fails. */
export type Attempt = (name: string, work: () => Promise<Scored>) => Promise<Scored>;

/**
 * Attempts each piece of work as a step of a Workflow, again when it fails, so that what is retried is one item. One
 * the API refuses outright is not tried again. The fault is put in words here, since an error that leaves a step keeps
 * only its message.
 */
export function inSteps(step: WorkflowStep): Attempt {
    return async (name, work) =>
        step.do(name, { retries: { limit: 2, delay: '10 seconds' }, timeout: '5 minutes' }, async () => {
            try {
                return await work();
            } catch (error) {
                throw isRefusal(error) ? new NonRetryableError(faultOf(error)) : new Error(faultOf(error));
            }
        });
}

/** Asks the model about one item and stores its judgment. */
async function scoreOne(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    judges: Readonly<Record<SourceKind, Judge>>,
    id: string,
    store: Store,
): Promise<Scored> {
    const { item, source } = schema;
    const shown = await database
        .select({
            id: item.id,
            source: source.name,
            kind: source.kind,
            publishedOn: item.publishedOn,
            title: item.title,
            summary: item.summary,
        })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .where(eq(item.id, id))
        .get();
    if (shown === undefined) {
        throw new Error(`There is no item ${id}`);
    }
    const { judged, stopped, usage } = await scoreItem(client, judges[shown.kind], shown);
    if (judged !== null) {
        await store({ ...judged, id });
    }
    return { title: shown.title, stopped, usage };
}

/**
 * Scores the items of `plan`, each by itself from the question to the stored score, so that one that fails costs no
 * other. One that fails however often it is attempted is left as it was, for the next run, and named in what this
 * answers.
 *
 * One the model will not judge is left out for good, as an item in doubt is. If it would judge none, the trouble is
 * not an item's: nothing is stored, and the next run tries again.
 */
export async function scoreAll(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    { ids, preferences, now }: Plan,
    store: Store,
    attempt: Attempt,
): Promise<ScoringOutcome> {
    const today = new Date(now).toISOString().slice(0, 10);
    const judgeOfKind = (kind: SourceKind): Judge => judgeFor(preferencesFor(preferences, kind), today);
    const judges = { read: judgeOfKind('read'), watch: judgeOfKind('watch'), listen: judgeOfKind('listen') };
    const askOne = async (id: string): Promise<{ id: string } & (Scored | { failed: string })> => {
        try {
            // Named by its id: a Workflow that resumes finds what a step answered by its name.
            return { id, ...(await attempt(`score ${id}`, async () => scoreOne(database, client, judges, id, store))) };
        } catch (error) {
            return { id, failed: faultOf(error) };
        }
    };
    // The first goes before the rest, so that the API has the prompt stored before the others ask for it. Where the
    // kinds differ in their likes or dislikes so do their prompts, and the first few of the other kinds store theirs.
    const [first, ...rest] = ids;
    const all = first === undefined ? [] : [await askOne(first), ...(await pooled(rest, AT_ONCE, askOne))];
    const answered = all.flatMap((one) => ('failed' in one ? [] : [one]));
    const declined = answered.filter(({ stopped }) => stopped !== null);
    const isModelWell = declined.length < answered.length;
    for (const { id, title, stopped, usage } of isModelWell ? declined : []) {
        await attempt(`leave out ${id}`, async () => {
            await store({
                id,
                score: 0,
                category: UNSCORABLE,
                topic: 'Other',
                reason: `The scoring model stopped at it: ${String(stopped)}.`,
                form: null,
                likes: null,
                dislikes: null,
            });
            return { title, stopped, usage };
        });
    }
    const scored = isModelWell ? answered.length : 0;
    return {
        ...total(answered.map(({ usage }) => usage)),
        scored,
        unscored: ids.length - scored,
        stopped: [
            ...new Set(all.flatMap((one) => ('failed' in one ? [one.failed] : []))),
            ...(isModelWell
                ? declined.map(({ title, stopped }) => `${String(stopped)}: left out "${title}"`)
                : declined.slice(0, 1).map(({ stopped }) => String(stopped))),
        ],
    };
}

/** Stores a judgment as the item's score, made by the version of the preferences `versionId` names. */
function liveStore(database: Orm, versionId: number): Store {
    const { score } = schema;
    return async ({ id, ...judgment }) => {
        const judged = { ...judgment, model: SCORING_MODEL, preferencesVersionId: versionId };
        await database
            .insert(score)
            .values({ ...judged, itemId: id })
            // Scoring finds no duplicates now; what an earlier way of it found goes with its score.
            .onConflictDoUpdate({ target: score.itemId, set: { ...judged, duplicateOf: null, updatedAt: schema.NOW } });
    };
}

/**
 * What a run is to score, and by which version of the preferences. The version is null when there is nothing to score
 * or no preferences to score by.
 */
export async function planScoring(
    database: Orm,
    now: Date,
    rescore?: Rescore,
): Promise<{ ids: string[]; version: { preferences: ScoringPreferences; versionId: number } | null }> {
    const ids = await toScore(database, now, rescore);
    // Scores are everyone's until they belong to each reader, and are made by the first reader's preferences.
    const [reader] = ids.length === 0 ? [] : await readers(database);
    return { ids, version: reader === undefined ? null : await scoringVersion(database, reader) };
}

/** Scores what a run planned to. */
export async function scorePlanned(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    now: Date,
    { ids, version }: Awaited<ReturnType<typeof planScoring>>,
    attempt: Attempt,
): Promise<ScoringOutcome> {
    if (version === null) {
        const stopped = ids.length === 0 ? [] : ['no preferences are set'];
        return { ...total([]), scored: 0, unscored: ids.length, stopped };
    }
    const plan = { ids, preferences: version.preferences, now: now.toISOString() };
    return scoreAll(database, client, plan, liveStore(database, version.versionId), attempt);
}
