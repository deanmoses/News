import { momentOf, TRIAL_PROPOSAL, type Trial, type TrialBody } from '@news/shared';
import { and, eq, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import { isThroughPeople } from '../pipeline/scores';
import { type ScoringOutcome, centsFor, countRescored } from '../pipeline/scoring';
import { aboutChange } from '../settings/about';
import { type UserActor, Refused } from '../settings/changes';
import { DISLIKES, LIKES, listChange } from '../settings/lists';
import { readSettings } from '../settings/read';
import { type Statement, type Write, changeSettings } from '../settings/save';
import { scoringPreferences } from '../settings/scoring';
import { latestVersionId, versionStatement } from '../settings/version';
import { compare } from './compare';
import { basis, proposalOf, proposed } from './proposal';

// A trial: a change to the preferences tried before it is made (deanmoses/News#96). A user has at most one. Starting
// one stores what it proposes and has a Workflow score it; nothing here changes a setting or a live score.

/** How long a trial's scoring gets before its silence is a failure. */
const GRACE_MS = 60 * 60 * 1000;

const NO_TRIAL = 'There is no trial';
const STILL_SCORING = 'A trial is still scoring';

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
        throw new Refused(409, STILL_SCORING);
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
    // Only the trial that was looked at makes way, and a user's one place is claimed before the Workflow is created. So
    // of two started at once, one finds the place taken, and only the other is paid for.
    const [, [row]] = await database.batch([
        database.delete(trial).where(and(eq(trial.username, username), eq(trial.id, earlier?.id ?? 0))),
        database
            .insert(trial)
            .values({ username, note, proposal: JSON.stringify(proposal), base: basis(live) })
            .onConflictDoNothing({ target: trial.username })
            .returning(),
    ]);
    if (row === undefined) {
        throw new Refused(409, STILL_SCORING);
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

/** What makes the trial's scores the user's live ones, of their latest version, and removes it. */
function takeScores(write: Write, username: string, id: number): Statement[] {
    const { score, trial, trialScore } = schema;
    const judged = Object.fromEntries(
        Object.entries(schema.judgmentOf(score)).map(([field, { name }]) => [
            field,
            sql`excluded.${sql.identifier(name)}`,
        ]),
    );
    return [
        // Fails the batch when the trial was rejected, accepted or replaced meanwhile: its scores went with it.
        write
            .select({
                isThere: sql`CASE WHEN EXISTS (SELECT 1 FROM ${trial} WHERE ${trial.id} = ${id}) THEN 1 ELSE json('') END`,
            })
            .from(sql`(SELECT 1)`),
        write
            .insert(score)
            .select((from) =>
                from
                    .select({
                        username: sql<string>`${username}`.as('username'),
                        itemId: trialScore.itemId,
                        ...schema.judgmentOf(trialScore),
                        preferencesVersionId: latestVersionId(username).as('preferences_version_id'),
                        throughPeople: isThroughPeople(write, username, sql`${trialScore.itemId}`).as('through_people'),
                        createdAt: sql<string>`${schema.NOW}`.as('created_at'),
                        updatedAt: sql<string>`${schema.NOW}`.as('updated_at'),
                    })
                    .from(trialScore)
                    .where(eq(trialScore.trialId, id)),
            )
            .onConflictDoUpdate({
                target: [score.username, score.itemId],
                set: {
                    ...judged,
                    preferencesVersionId: sql`excluded.preferences_version_id`,
                    updatedAt: schema.NOW,
                },
            }),
        write.delete(trial).where(eq(trial.id, id)),
    ];
}

/**
 * Accepts the user's trial: makes the text and each list it proposes the user's, recorded as the settings' own
 * operations with the trial's note as their why, makes its scores the live ones, and removes it, all or nothing. So the
 * reading view is the one the trial showed, and nothing is scored a second time.
 *
 * @throws Refused when there is no trial, when it has not been scored, and when the preferences are no
 * longer what they were as it started: the proposal would undo whatever changed them, and its scores would not be
 * those of the result.
 */
export async function acceptTrial(database: Orm, actor: UserActor, now = new Date()): Promise<void> {
    const { username } = actor;
    const row = await rowOf(database, username);
    if (row === undefined) {
        throw new Refused(404, NO_TRIAL);
    }
    if (stateOf(row, now) !== 'ready') {
        throw new Refused(409, 'The trial has not been scored');
    }
    const proposal = parsed(TRIAL_PROPOSAL, row.proposal);
    const { about, likes, dislikes } = proposal;
    const why = row.note ?? undefined;
    try {
        await changeSettings(database, actor, (snapshot, write) => {
            const { settings } = snapshot;
            if (basis(settings) !== row.base) {
                throw new Refused(409, 'The preferences have changed since the trial started. Start it again.');
            }
            const likeRows = likes?.map(({ id, ...fields }) => ({ id, fields }));
            const dislikeRows = dislikes?.map(({ id, ...fields }) => ({ id, fields }));
            const made = [
                ...(about === undefined ? [] : [aboutChange(write, username, settings.about, about, why)]),
                ...(likeRows === undefined ? [] : [listChange(LIKES, snapshot, write, username, likeRows, why)]),
                ...(dislikeRows === undefined
                    ? []
                    : [listChange(DISLIKES, snapshot, write, username, dislikeRows, why)]),
            ];
            return {
                changes: made.flatMap(({ changes }) => changes),
                statements: made.flatMap(({ statements }) => statements),
                alongside: [
                    versionStatement(write, username, scoringPreferences(proposed(settings, proposal))),
                    ...takeScores(write, username, row.id),
                ],
                answer: undefined,
            };
        });
    } catch (error) {
        if ((await rowOf(database, username))?.id !== row.id) {
            throw new Refused(404, NO_TRIAL);
        }
        throw error;
    }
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
