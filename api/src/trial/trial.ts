import { momentOf, TRIAL_PROPOSAL, type Trial, type TrialBody } from '@news/shared';
import { eq, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import { type ScoringOutcome, centsFor, countRescored } from '../pipeline/scoring';
import { setAbout } from '../settings/about';
import { type UserActor, Refused } from '../settings/changes';
import { DISLIKES, LIKES, matchRows } from '../settings/lists';
import { readSettings } from '../settings/read';
import { scoringVersion } from '../settings/version';
import { compare } from './compare';
import { basis, proposalOf } from './proposal';

// A trial: a change to the preferences tried before it is made (deanmoses/News#96). A user has at most one. Starting
// one stores what it proposes and has a Workflow score it; nothing here changes a setting or a live score.

/** How long a trial's scoring gets before its silence is a failure. */
const GRACE_MS = 60 * 60 * 1000;

type Row = typeof schema.trial.$inferSelect;
type TrialEnv = Pick<Env, 'DB' | 'TRIAL'>;

/** What a trial's row holds of what its scoring did. */
const OUTCOME = valibot.object({
    scored: valibot.number(),
    unscored: valibot.number(),
    stopped: valibot.array(valibot.string()),
});

function parsed<Shape extends valibot.GenericSchema>(shape: Shape, json: string): valibot.InferOutput<Shape> {
    return valibot.parse(valibot.pipe(valibot.string(), valibot.parseJson(), shape), json);
}

function stateOf(row: Row, now: Date): Trial['state'] {
    if (row.finishedAt === null) {
        return now.getTime() - Date.parse(row.createdAt) < GRACE_MS ? 'scoring' : 'failed';
    }
    return row.error === null ? 'ready' : 'failed';
}

/** The Workflow instance that scores the trial with `id`. */
function instanceOf(id: number): string {
    return `trial-${String(id)}`;
}

async function rowOf(database: Orm, username: string): Promise<Row | undefined> {
    return database.select().from(schema.trial).where(eq(schema.trial.username, username)).get();
}

async function report(database: Orm, row: Row, now: Date): Promise<Trial> {
    const state = stateOf(row, now);
    const outcome = row.outcome === null ? null : parsed(OUTCOME, row.outcome);
    return {
        id: row.id,
        state,
        startedAt: row.createdAt,
        note: row.note,
        proposal: parsed(TRIAL_PROPOSAL, row.proposal),
        error: row.error ?? (state === 'failed' ? 'The trial did not finish scoring' : null),
        scored: outcome?.scored ?? null,
        unscored: outcome?.unscored ?? null,
        stopped: outcome?.stopped ?? [],
        comparison: state === 'ready' ? await compare(database, row.username, row.id, now) : null,
    };
}

/**
 * The user's trial, with what it would change of the reading view once it has been scored; null when they have none.
 */
export async function readTrial(database: Orm, username: string, now: Date): Promise<Trial | null> {
    const row = await rowOf(database, username);
    return row === undefined ? null : report(database, row, now);
}

/** The user's trial that is ready and that they have neither accepted nor rejected; null when there is none. */
export async function waitingTrial(
    database: Orm,
    username: string,
    now: Date,
): Promise<Pick<Trial, 'id' | 'note' | 'startedAt'> | null> {
    const row = await rowOf(database, username);
    return row === undefined || stateOf(row, now) !== 'ready'
        ? null
        : { id: row.id, note: row.note, startedAt: row.createdAt };
}

/** The id of the user's trial, to show the reading view under it; null when they have none. */
export async function trialId(database: Orm, username: string): Promise<number | null> {
    return (await rowOf(database, username))?.id ?? null;
}

/**
 * How many items a trial the user started now would score, and about what that costs, in whole US cents. What it
 * proposes makes no difference: everything the reading view could show is scored.
 */
export async function trialCost(database: Orm, username: string, now: Date): Promise<{ items: number; cents: number }> {
    const items = await countRescored(database, { username, readingView: true }, now);
    return { items, cents: centsFor(items) };
}

/**
 * Starts a trial of `body` for the user, in place of one that has finished, and answers it. The scoring is a
 * Workflow's, which outlives this call.
 *
 * @param options.replacesWaiting - Whether it may take the place of one that is ready and not yet decided on.
 * @throws Refused when the proposal names what is not there, and while the user's trial is still scoring, since each
 * costs money.
 */
export async function startTrial(
    env: TrialEnv,
    username: string,
    body: TrialBody,
    { now = new Date(), replacesWaiting = true }: { now?: Date; replacesWaiting?: boolean } = {},
): Promise<Trial> {
    const database = orm(env.DB);
    const { trial } = schema;
    const { note, ...lists } = body;
    const live = await readSettings(database, username);
    const proposal = proposalOf(live, lists);
    const earlier = await rowOf(database, username);
    if (earlier !== undefined && stateOf(earlier, now) === 'scoring') {
        throw new Refused(409, 'A trial is still scoring');
    }
    if (earlier !== undefined && stateOf(earlier, now) === 'ready' && !replacesWaiting) {
        const named = earlier.note === null ? '' : `, "${earlier.note}",`;
        throw new Refused(
            409,
            `An earlier trial${named} is ready and not yet accepted or rejected. This would remove it.`,
        );
    }
    // The trial's preview shows what has a score, beside that score.
    if ((await database.$count(schema.score, eq(schema.score.username, username))) === 0) {
        throw new Refused(409, 'Nothing has been scored yet to try it on. Save the preferences, then check for news.');
    }
    const [, [row]] = await database.batch([
        database.delete(trial).where(eq(trial.username, username)),
        database
            .insert(trial)
            .values({ username, note, proposal: JSON.stringify(proposal), base: basis(live) })
            .returning(),
    ]);
    if (row === undefined) {
        throw new Error('The trial was not stored');
    }
    try {
        await env.TRIAL.create({ id: instanceOf(row.id), params: { trialId: row.id } });
    } catch (error) {
        await recordEnd(database, row.id, null, `The scoring could not be started: ${String(error)}`);
        throw error;
    }
    return report(database, row, now);
}

/**
 * Rejects the user's trial: removes it and its scores, and stops its scoring if that is still going. Answers whether
 * there was one.
 */
export async function rejectTrial(env: TrialEnv, username: string): Promise<boolean> {
    const database = orm(env.DB);
    const row = await rowOf(database, username);
    if (row === undefined) {
        return false;
    }
    await database.delete(schema.trial).where(eq(schema.trial.id, row.id));
    if (row.finishedAt === null) {
        try {
            const instance = await env.TRIAL.get(instanceOf(row.id));
            await instance.terminate();
        } catch {
            // It has ended, or never started. Whatever it still scores has no trial to be stored against.
        }
    }
    return true;
}

/**
 * Accepts the user's trial: makes the text and each list it proposes the user's, by the settings' own operations with the trial's
 * note as their why, makes its scores the live ones, and removes it. So the reading view is the one the trial showed,
 * and nothing is scored a second time.
 *
 * @throws Refused when there is no trial, when it has not been scored, and when the preferences are no
 * longer what they were as it started: the proposal would undo whatever changed them, and its scores would not be
 * those of the result.
 */
export async function acceptTrial(database: Orm, actor: UserActor, now = new Date()): Promise<void> {
    const { score, trial, trialScore } = schema;
    const row = await rowOf(database, actor.username);
    if (row === undefined) {
        throw new Refused(404, 'There is no trial');
    }
    if (stateOf(row, now) !== 'ready') {
        throw new Refused(409, 'The trial has not been scored');
    }
    if (basis(await readSettings(database, actor.username)) !== row.base) {
        throw new Refused(409, 'The preferences have changed since the trial started. Start it again.');
    }
    const { about, likes, dislikes } = parsed(TRIAL_PROPOSAL, row.proposal);
    const why = row.note ?? undefined;
    if (about !== undefined) {
        await setAbout(database, actor, about, why);
    }
    if (likes !== undefined) {
        await matchRows(
            LIKES,
            database,
            actor,
            likes.map(({ id, ...fields }) => ({ id, fields })),
            why,
        );
    }
    if (dislikes !== undefined) {
        await matchRows(
            DISLIKES,
            database,
            actor,
            dislikes.map(({ id, ...fields }) => ({ id, fields })),
            why,
        );
    }
    // The version the trial's scores are of: the preferences as they now are, which scoring alone records.
    const { versionId } = await scoringVersion(database, actor.username);
    const judged = Object.fromEntries(
        Object.entries(schema.judgmentOf(score)).map(([field, { name }]) => [
            field,
            sql`excluded.${sql.identifier(name)}`,
        ]),
    );
    await database.batch([
        database
            .insert(score)
            .select(
                database
                    .select({
                        username: sql<string>`${actor.username}`.as('username'),
                        itemId: trialScore.itemId,
                        ...schema.judgmentOf(trialScore),
                        preferencesVersionId: sql<number>`${versionId}`.as('preferences_version_id'),
                        createdAt: sql<string>`${schema.NOW}`.as('created_at'),
                        updatedAt: sql<string>`${schema.NOW}`.as('updated_at'),
                    })
                    .from(trialScore)
                    .where(eq(trialScore.trialId, row.id)),
            )
            .onConflictDoUpdate({
                target: [score.username, score.itemId],
                set: {
                    ...judged,
                    preferencesVersionId: sql`excluded.preferences_version_id`,
                    updatedAt: schema.NOW,
                },
            }),
        database.delete(trial).where(eq(trial.id, row.id)),
    ]);
}

/**
 * Records how a trial's scoring ended. A trial rejected meanwhile has no row, and nothing is recorded.
 *
 * @param outcome - What the scoring did, or null when it stopped before it could say.
 * @param error - Why it stopped, or null when it scored something.
 */
export async function recordEnd(
    database: Orm,
    id: number,
    outcome: ScoringOutcome | null,
    error: string | null,
): Promise<void> {
    await database
        .update(schema.trial)
        .set({
            finishedAt: momentOf(new Date()),
            outcome: outcome === null ? null : JSON.stringify(outcome),
            error,
        })
        .where(eq(schema.trial.id, id));
}
