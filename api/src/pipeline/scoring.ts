import type { WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import type Anthropic from '@anthropic-ai/sdk';
import type { SourceKind } from '@news/shared';
import { type SQL, and, asc, count, eq, inArray, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { users } from '../settings/feeds';
import { scoringVersion } from '../settings/version';
import { faultOf, isRefusal } from './fault';
import { pooled } from './pool';
import { type ScoringPreferences, preferencesFor } from './prompt';
import { isTheirs, isWaiting, isYoung, scoreOf } from './scores';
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
    username: string;
    /** The names of sources whose items are all scored again, as after a change to their stance. */
    sources?: readonly string[] | undefined;
    /**
     * Whether the whole reading view is scored again, as after a change to the text about the user, a like or a
     * dislike: every item young enough to make the cut that they have not closed, the ones left out included, since the
     * change may bring one in.
     */
    readingView?: boolean | undefined;
    /** The ids of items scored again, as those that a change to one like or dislike bears on. */
    items?: readonly string[] | undefined;
}

/** The items of the user's that `rescore` names, as a condition on `item` joined to its source and their score. */
export function rescored(
    database: Orm,
    { username, sources = [], readingView = false, items = [] }: Rescore,
    now: Date,
): SQL | undefined {
    const { item, source } = schema;
    const isOpen = sql`NOT EXISTS (
        SELECT 1 FROM item_state closed WHERE closed.item_id = ${item.id} AND closed.username = ${username}
    )`;
    const named = or(
        inArray(source.name, [...sources]),
        // One value however many there are, since D1 takes a hundred in a statement.
        items.length === 0 ? undefined : sql`${item.id} IN (SELECT value FROM json_each(${JSON.stringify(items)}))`,
        readingView ? and(isYoung(now), isOpen) : undefined,
    );
    return and(isTheirs(database, username, now), named);
}

/** What scoring an item costs in US cents, rounded up from what runs in December 2026 used. */
const CENTS_PER_ITEM = 0.027;

/** About what scoring `items` items costs, in whole US cents. */
export function centsFor(items: number): number {
    return Math.ceil(items * CENTS_PER_ITEM);
}

/** How many items `rescore` would score again, so that what it costs can be said before it is asked for. */
export async function countRescored(database: Orm, rescore: Rescore, now: Date): Promise<number> {
    const { item, score, source } = schema;
    const counted = await database
        .select({ items: count() })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(score, scoreOf(rescore.username))
        .where(rescored(database, rescore, now))
        .get();
    return counted?.items ?? 0;
}

/** The ids of the items `condition` picks, which is on `item` joined to its source and the user's score. */
export async function idsOf(database: Orm, username: string, condition: SQL | undefined): Promise<string[]> {
    const { item, score, source } = schema;
    const rows = await database
        .select({ id: item.id })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(score, scoreOf(username))
        .where(condition)
        .orderBy(asc(item.id))
        .all();
    return rows.map(({ id }) => id);
}

/**
 * The items a run scores for a user: every one that waits for a score, and one that has one only when `rescore` names
 * it, as after a change to the preferences that bears on it. Otherwise what the reading view shows holds still.
 *
 * @param now - The moment of the run.
 */
async function toScore(database: Orm, username: string, now: Date, rescore?: Rescore): Promise<string[]> {
    const again = rescore?.username === username ? rescored(database, rescore, now) : undefined;
    return idsOf(database, username, or(isWaiting(database, username, now), again));
}

/**
 * What scoring goes by, decided once as it starts so that every item is judged alike. It is plain data, since a
 * Workflow keeps what its steps answer.
 */
export interface Plan {
    /** The user they are scored for. */
    username: string;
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
    { username, ids, preferences, now }: Plan,
    store: Store,
    attempt: Attempt,
): Promise<ScoringOutcome> {
    const today = new Date(now).toISOString().slice(0, 10);
    const judgeOfKind = (kind: SourceKind): Judge => judgeFor(preferencesFor(preferences, kind), today);
    const judges = { read: judgeOfKind('read'), watch: judgeOfKind('watch'), listen: judgeOfKind('listen') };
    const askOne = async (id: string): Promise<{ id: string } & (Scored | { failed: string })> => {
        try {
            // Named by the user and the item: a Workflow keeps what a step answered by its name, and gives it again
            // to another step of that name.
            return {
                id,
                ...(await attempt(`score ${username} ${id}`, async () =>
                    scoreOne(database, client, judges, id, store),
                )),
            };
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
        await attempt(`leave out ${username} ${id}`, async () => {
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

/** Stores a judgment as the user's score of the item, made by the version of their preferences `versionId` names. */
function liveStore(database: Orm, username: string, versionId: number): Store {
    const { score } = schema;
    return async ({ id, ...judgment }) => {
        const judged = { ...judgment, model: SCORING_MODEL, preferencesVersionId: versionId };
        await database
            .insert(score)
            .values({ ...judged, username, itemId: id })
            .onConflictDoUpdate({
                target: [score.username, score.itemId],
                // Scoring finds no duplicates now; what an earlier way of it found goes with its score.
                set: { ...judged, duplicateOf: null, updatedAt: schema.NOW },
            });
    };
}

/** What a run is to score for one user, and by which version of their preferences. */
interface UserPlan extends Pick<Plan, 'username' | 'ids' | 'preferences'> {
    versionId: number;
}

/** What a run is to score for each user it has anything to score for, the first user first. */
export async function planScoring(database: Orm, now: Date, rescore?: Rescore): Promise<UserPlan[]> {
    const plans: UserPlan[] = [];
    for (const username of await users(database)) {
        const ids = await toScore(database, username, now, rescore);
        if (ids.length > 0) {
            plans.push({ username, ids, ...(await scoringVersion(database, username)) });
        }
    }
    return plans;
}

/**
 * Scores what a run planned to, one user after another, and answers what that did for them all. Each user's is
 * judged apart, so trouble with one's costs the others nothing.
 */
export async function scorePlanned(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    now: Date,
    plans: readonly UserPlan[],
    attempt: Attempt,
): Promise<ScoringOutcome> {
    const outcomes: ScoringOutcome[] = [];
    for (const { versionId, ...plan } of plans) {
        const store = liveStore(database, plan.username, versionId);
        outcomes.push(await scoreAll(database, client, { ...plan, now: now.toISOString() }, store, attempt));
    }
    const sum = (of: (outcome: ScoringOutcome) => number): number =>
        outcomes.reduce((all, outcome) => all + of(outcome), 0);
    return {
        ...total(outcomes),
        scored: sum(({ scored }) => scored),
        unscored: sum(({ unscored }) => unscored),
        stopped: [...new Set(outcomes.flatMap(({ stopped }) => stopped))],
    };
}
