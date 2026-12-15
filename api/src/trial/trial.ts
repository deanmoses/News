import { TRIAL_PROPOSAL, type Trial, type TrialBody } from '@news/shared';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import type { ScoringOutcome } from '../pipeline/scoring';
import { Refused } from '../settings/changes';
import { readSettings } from '../settings/read';
import { compare } from './compare';
import { basis, proposalOf } from './proposal';

// A trial: a change to the preferences tried before it is made (deanmoses/News#96). A reader has at most one. Starting
// one stores what it proposes and has a Workflow score it; nothing here changes a setting or a live score.

/** How long a trial's scoring gets before its silence is a failure. */
const GRACE_MS = 15 * 60 * 1000;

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

async function rowOf(database: Orm, reader: string): Promise<Row | undefined> {
    return database.select().from(schema.trial).where(eq(schema.trial.username, reader)).get();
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
        comparison: state === 'ready' ? await compare(database, row.id, now) : null,
    };
}

/** The reader's trial, with what it would change of the page once it has been scored; null when they have none. */
export async function readTrial(database: Orm, reader: string, now: Date): Promise<Trial | null> {
    const row = await rowOf(database, reader);
    return row === undefined ? null : report(database, row, now);
}

/** The id of the reader's trial, for reading the page under it; null when they have none. */
export async function trialId(database: Orm, reader: string): Promise<number | null> {
    return (await rowOf(database, reader))?.id ?? null;
}

/**
 * Starts a trial of `body` for the reader, in place of one that has finished, and answers it. The scoring is a
 * Workflow's, which outlives this call.
 *
 * @throws Refused when the proposal names what is not there, and while the reader's trial is still scoring, since each
 * costs money.
 */
export async function startTrial(env: TrialEnv, reader: string, body: TrialBody, now = new Date()): Promise<Trial> {
    const database = orm(env.DB);
    const { trial } = schema;
    const { note, ...lists } = body;
    const live = await readSettings(database);
    const proposal = await proposalOf(database, live, lists);
    const earlier = await rowOf(database, reader);
    if (earlier !== undefined && stateOf(earlier, now) === 'scoring') {
        throw new Refused(409, 'A trial is still scoring');
    }
    const [, [row]] = await database.batch([
        database.delete(trial).where(eq(trial.username, reader)),
        database
            .insert(trial)
            .values({ username: reader, note: note ?? null, proposal: JSON.stringify(proposal), base: basis(live) })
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
 * Rejects the reader's trial: removes it and its scores, and stops its scoring if that is still going. Answers whether
 * there was one.
 */
export async function rejectTrial(env: TrialEnv, reader: string): Promise<boolean> {
    const database = orm(env.DB);
    const row = await rowOf(database, reader);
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
            finishedAt: new Date().toISOString(),
            outcome: outcome === null ? null : JSON.stringify(outcome),
            error,
        })
        .where(eq(schema.trial.id, id));
}
