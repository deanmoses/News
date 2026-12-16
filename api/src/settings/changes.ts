import type { ChangeSubject, SettingsChange, SettingsChanges } from '@news/shared';
import { type SQL, and, asc, desc, eq, gt, lt, or } from 'drizzle-orm';
import { type Orm, schema } from '../db';

/** How many changes one request answers. */
const CHANGES_MAX = 100;

function parsed(json: string | null): unknown {
    return json === null ? null : JSON.parse(json);
}

type Row = typeof schema.settingsChange.$inferSelect;

function changeOf(row: Row): SettingsChange {
    return {
        id: row.id,
        at: row.createdAt,
        username: row.username,
        via: row.via,
        tokenName: row.tokenName,
        operation: row.operation,
        subject: row.subject,
        subjectId: row.subjectId,
        before: parsed(row.before),
        after: parsed(row.after),
        why: row.why,
    };
}

/**
 * The changes that are the user's to see: their own, and the pipeline's, which are to everyone's feeds. A restore from
 * before they said whose settings were restored is nobody's to see.
 */
export function changesFor(username: string): SQL | undefined {
    const { username: owner, via } = schema.settingsChange;
    return or(eq(owner, username), eq(via, 'pipeline'));
}

/**
 * The user's record of changes to the settings, the latest first: a hundred, from the one before `before` when it is given.
 */
export async function readChanges(database: Orm, username: string, before: number | null): Promise<SettingsChanges> {
    const { settingsChange } = schema;
    const rows = await database
        .select()
        .from(settingsChange)
        .where(and(changesFor(username), before === null ? undefined : lt(settingsChange.id, before)))
        .orderBy(desc(settingsChange.id))
        .limit(CHANGES_MAX + 1)
        .all();
    const changes = rows.slice(0, CHANGES_MAX).map((row) => changeOf(row));
    return { changes, next: rows.length > CHANGES_MAX ? (changes.at(-1)?.id ?? null) : null };
}

/** Every change anyone made after the one with id `after`, the earliest first, for the backup to keep. */
export async function changesAfter(database: Orm, after: number): Promise<SettingsChange[]> {
    const { settingsChange } = schema;
    const rows = await database
        .select()
        .from(settingsChange)
        .where(gt(settingsChange.id, after))
        .orderBy(asc(settingsChange.id))
        .all();
    return rows.map((row) => changeOf(row));
}

/** Who is changing a setting: the user it is changed for, and how the change came in. */
export type Actor =
    | { username: string; via: 'session' }
    | { username: string; via: 'token'; tokenName: string }
    | { username: null; via: 'pipeline' };

/** Someone changing what is theirs: any actor but the pipeline, which has no settings of its own. */
export type UserActor = Exclude<Actor, { username: null }>;

/** A change to record: what was done to which row, and the row's fields on each side of it. */
export interface Change {
    operation: string;
    subject: ChangeSubject;
    subjectId: number | null;
    before: unknown;
    after: unknown;
    why?: string | undefined;
}

/** The row that records `change`, which changeSettings() (api/src/settings/save.ts) stores with the change itself. */
export function changeRow(actor: Actor, change: Change): typeof schema.settingsChange.$inferInsert {
    return {
        username: actor.username,
        via: actor.via,
        tokenName: actor.via === 'token' ? actor.tokenName : null,
        operation: change.operation,
        subject: change.subject,
        subjectId: change.subjectId,
        before: change.before === null ? null : JSON.stringify(change.before),
        after: change.after === null ? null : JSON.stringify(change.after),
        why: change.why ?? null,
    };
}

/** An operation that will not be done, with the status that says why: 400, 404 or 409. */
export class Refused extends Error {
    readonly status: 400 | 404 | 409;

    constructor(status: 400 | 404 | 409, message: string) {
        super(message);
        this.name = 'Refused';
        this.status = status;
    }
}
