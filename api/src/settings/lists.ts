import type { ChangeSubject, Dislike, Like } from '@news/shared';
import { type SQL, asc, eq, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { type Orm, schema } from '../db';
import { type ReaderActor, Refused, changeRow } from './changes';

// The operations on the two lists of preferences: likes and dislikes. Every list has the
// same four (add a row at the end, edit a row, remove one, put the list in a new order), so they are written once, over
// what each list says of its own table. A list is one reader's: no operation sees a row of another's. Each stores the change with the row that records it in one batch.

type Statement = BatchItem<'sqlite'>;

/** A row of a list without its id: what an addition gives and a change records. */
type Fields<Entry> = Omit<Entry, 'id'>;

/** What a list says of its own table, for the operations all lists share. */
interface List<Entry extends { id: number }> {
    subject: ChangeSubject;
    /** The id of the row added last, for the statement that records an addition in the same batch. */
    newestId: SQL;
    /** The reader's rows in their order, each with where it sits. */
    rows: (database: Orm, reader: string) => Promise<{ entry: Entry; position: number }[]>;
    add: (database: Orm, reader: string, fields: Fields<Entry>, position: number) => Statement;
    set: (database: Orm, id: number, fields: Partial<Fields<Entry>>) => Statement;
    place: (database: Orm, id: number, position: number) => Statement;
    remove: (database: Orm, id: number) => Statement;
    /** Why `fields` cannot be a row's beside the list's other rows, when it cannot. */
    clash?: (others: readonly Entry[], fields: Partial<Fields<Entry>>) => string | null;
}

async function found<Entry extends { id: number }>(
    list: List<Entry>,
    database: Orm,
    reader: string,
    id: number,
): Promise<{ entry: Entry; others: Entry[] }> {
    const rows = await list.rows(database, reader);
    const row = rows.find(({ entry }) => entry.id === id);
    if (row === undefined) {
        throw new Refused(404, `No such ${list.subject}`);
    }
    return { entry: row.entry, others: rows.map(({ entry }) => entry).filter((entry) => entry.id !== id) };
}

function refuseClash<Entry extends { id: number }>(
    list: List<Entry>,
    others: readonly Entry[],
    fields: Partial<Fields<Entry>>,
): void {
    const clash = list.clash?.(others, fields) ?? null;
    if (clash !== null) {
        throw new Refused(409, clash);
    }
}

/** Adds a row at the end of the list, and answers it. */
export async function addRow<Entry extends { id: number }>(
    list: List<Entry>,
    database: Orm,
    actor: ReaderActor,
    fields: Fields<Entry>,
    why?: string,
): Promise<Entry> {
    const rows = await list.rows(database, actor.reader);
    refuseClash(
        list,
        rows.map(({ entry }) => entry),
        fields,
    );
    const position = Math.max(-1, ...rows.map((row) => row.position)) + 1;
    await database.batch([
        list.add(database, actor.reader, fields, position),
        database.insert(schema.settingsChange).values({
            ...changeRow(actor, {
                operation: `${list.subject}.add`,
                subject: list.subject,
                subjectId: null,
                before: null,
                after: fields,
                why,
            }),
            subjectId: list.newestId,
        }),
    ]);
    const added = (await list.rows(database, actor.reader)).at(-1);
    if (added === undefined) {
        throw new Error('The new row was not stored');
    }
    return added.entry;
}

/**
 * Sets the fields given on a row and leaves the rest, and answers the row as it now is. Records nothing if none
 * differs.
 */
export async function editRow<Entry extends { id: number }>(
    list: List<Entry>,
    database: Orm,
    actor: ReaderActor,
    id: number,
    fields: Partial<Fields<Entry>>,
    why?: string,
): Promise<Entry> {
    const { entry, others } = await found(list, database, actor.reader, id);
    const edited: Entry = { ...entry, ...fields };
    if (JSON.stringify(edited) === JSON.stringify(entry)) {
        return entry;
    }
    refuseClash(list, others, fields);
    await database.batch([
        list.set(database, id, fields),
        database.insert(schema.settingsChange).values(
            changeRow(actor, {
                operation: `${list.subject}.edit`,
                subject: list.subject,
                subjectId: id,
                before: entry,
                after: edited,
                why,
            }),
        ),
    ]);
    return edited;
}

/** Removes a row. The rows after it keep their order. */
export async function removeRow<Entry extends { id: number }>(
    list: List<Entry>,
    database: Orm,
    actor: ReaderActor,
    id: number,
    why?: string,
): Promise<void> {
    const { entry } = await found(list, database, actor.reader, id);
    await database.batch([
        list.remove(database, id),
        database.insert(schema.settingsChange).values(
            changeRow(actor, {
                operation: `${list.subject}.remove`,
                subject: list.subject,
                subjectId: id,
                before: entry,
                after: null,
                why,
            }),
        ),
    ]);
}

/**
 * Puts the list in the order of `ids`, and answers it. Refused unless `ids` is every row of the list, each once: an
 * order worked out from a copy of the list that has since gained or lost a row is not applied.
 */
export async function reorderRows<Entry extends { id: number }>(
    list: List<Entry>,
    database: Orm,
    actor: ReaderActor,
    ids: readonly number[],
    why?: string,
): Promise<Entry[]> {
    const rows = await list.rows(database, actor.reader);
    const before = rows.map(({ entry }) => entry.id);
    if (ids.length !== before.length || new Set(ids).size !== ids.length || ids.some((id) => !before.includes(id))) {
        throw new Refused(409, 'ids must be every row of the list, each once');
    }
    const ordered = ids.flatMap((id) => rows.filter(({ entry }) => entry.id === id).map(({ entry }) => entry));
    if (ids.every((id, index) => id === before[index])) {
        return ordered;
    }
    await database.batch([
        database.insert(schema.settingsChange).values(
            changeRow(actor, {
                operation: `${list.subject}.reorder`,
                subject: list.subject,
                subjectId: null,
                before,
                after: ids,
                why,
            }),
        ),
        ...ids.map((id, index) => list.place(database, id, index)),
    ]);
    return ordered;
}

/**
 * Saves one row: the one with `id`, or a new one without it, then puts it just above the row `above` names when one is
 * given. Answers the row as it was, null for a new one, and as it now is.
 */
export async function saveRow<Entry extends { id: number }>(
    list: List<Entry>,
    database: Orm,
    actor: ReaderActor,
    row: { id: number; fields: Partial<Fields<Entry>> } | { id?: undefined; fields: Fields<Entry> },
    { above, why }: { above?: number | undefined; why?: string | undefined },
): Promise<{ was: Entry | null; now: Entry }> {
    const before = (await list.rows(database, actor.reader)).map(({ entry }) => entry);
    // Looked for first, so that a place that is not there leaves nothing half done.
    if (above !== undefined && (above === row.id || before.every(({ id }) => id !== above))) {
        throw new Refused(404, `No other ${list.subject} has the id ${String(above)}`);
    }
    const now =
        row.id === undefined
            ? await addRow(list, database, actor, row.fields, why)
            : await editRow(list, database, actor, row.id, row.fields, why);
    if (above !== undefined) {
        const others = before.map(({ id }) => id).filter((id) => id !== now.id);
        const ids = others.flatMap((id) => (id === above ? [now.id, id] : [id]));
        await reorderRows(list, database, actor, ids, why);
    }
    return { was: before.find(({ id }) => id === row.id) ?? null, now };
}

/**
 * Makes the list `rows`, in their order, by the list's own operations, each recorded as the change it is: a row of the
 * list whose id is not among theirs is removed, one that is and differs is edited, one with no id is added, and the
 * order is set last. This is how a whole list that was tried first is made (api/src/trial/). The operations are not one
 * batch, so one that is refused leaves those before it done.
 */
export async function matchRows<Entry extends { id: number }>(
    list: List<Entry>,
    database: Orm,
    actor: ReaderActor,
    rows: readonly { id?: number | undefined; fields: Fields<Entry> }[],
    why?: string,
): Promise<void> {
    const kept = new Set(rows.map(({ id }) => id));
    for (const { entry } of await list.rows(database, actor.reader)) {
        if (!kept.has(entry.id)) {
            await removeRow(list, database, actor, entry.id, why);
        }
    }
    const ids: number[] = [];
    for (const { id, fields } of rows) {
        const row =
            id === undefined
                ? await addRow(list, database, actor, fields, why)
                : await editRow(list, database, actor, id, fields, why);
        ids.push(row.id);
    }
    await reorderRows(list, database, actor, ids, why);
}

/** Why a row cannot take a name another row of its list has. */
function nameTaken(others: readonly { name: string }[], fields: { name?: string }, kind: string): string | null {
    return others.some(({ name }) => name === fields.name) ? `Another ${kind} has that name` : null;
}

const { readerDislike, readerLike } = schema;

/** A stored row as the list has it: what is its own, and where it sits. */
function placed<Row extends { position: number; username: string; createdAt: string; updatedAt: string }>({
    position,
    username,
    createdAt,
    updatedAt,
    ...entry
}: Row): { position: number; entry: Omit<Row, 'position' | 'username' | 'createdAt' | 'updatedAt'> } {
    return { position, entry };
}

export const LIKES: List<Like> = {
    subject: 'like',
    newestId: sql`(SELECT max(id) FROM ${readerLike})`,
    rows: async (database, reader) => {
        const rows = await database
            .select()
            .from(readerLike)
            .where(eq(readerLike.username, reader))
            .orderBy(asc(readerLike.position), asc(readerLike.id))
            .all();
        return rows.map((row) => placed(row));
    },
    add: (database, username, fields, position) =>
        database.insert(readerLike).values({ ...fields, username, position }),
    set: (database, id, fields) => database.update(readerLike).set(fields).where(eq(readerLike.id, id)),
    place: (database, id, position) => database.update(readerLike).set({ position }).where(eq(readerLike.id, id)),
    remove: (database, id) => database.delete(readerLike).where(eq(readerLike.id, id)),
    clash: (others, fields) => nameTaken(others, fields, 'like'),
};

export const DISLIKES: List<Dislike> = {
    subject: 'dislike',
    newestId: sql`(SELECT max(id) FROM ${readerDislike})`,
    rows: async (database, reader) => {
        const rows = await database
            .select()
            .from(readerDislike)
            .where(eq(readerDislike.username, reader))
            .orderBy(asc(readerDislike.position), asc(readerDislike.id))
            .all();
        return rows.map((row) => placed(row));
    },
    add: (database, username, fields, position) =>
        database.insert(readerDislike).values({ ...fields, username, position }),
    set: (database, id, fields) => database.update(readerDislike).set(fields).where(eq(readerDislike.id, id)),
    place: (database, id, position) => database.update(readerDislike).set({ position }).where(eq(readerDislike.id, id)),
    remove: (database, id) => database.delete(readerDislike).where(eq(readerDislike.id, id)),
    clash: (others, fields) => nameTaken(others, fields, 'dislike'),
};
