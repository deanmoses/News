import type { Dislike, Like } from '@news/shared';
import { eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { type Change, type UserActor, Refused } from './changes';
import type { Snapshot, Stored } from './read';
import { type Decided, type Statement, type Write, changeSettings } from './save';

// The operations on the two lists of preferences: likes and dislikes. Both have the same ones, so they are written
// once, over what each list says of its own table. A list is one user's: no operation sees a row of another's.
//
// An operation changes a Draft, the list in memory, which records each change as it is made. What is stored is the
// difference between the list as it was read and as the draft leaves it, however many changes that took.

/** A row of a list without its id: what an addition gives and a change records. */
type Fields<Entry> = Omit<Entry, 'id'>;

/** A row to store, whole. */
type Row<Entry> = Entry & Pick<Stored<Entry>, 'position'> & Partial<Pick<Stored<Entry>, 'createdAt'>>;

/** What a list says of its own table, for the operations both share. */
interface List<Entry extends { id: number; name: string }> {
    subject: 'like' | 'dislike';
    stored: (snapshot: Snapshot) => readonly Stored<Entry>[];
    row: (id: number, fields: Fields<Entry>) => Entry;
    add: (write: Write, username: string, row: Row<Entry>) => Statement;
    remove: (write: Write, id: number) => Statement;
}

const { userDislike, userLike } = schema;

export const LIKES: List<Like> = {
    subject: 'like',
    stored: ({ stored }) => stored.likes,
    row: (id, fields) => ({ id, ...fields }),
    add: (write, username, row) => write.insert(userLike).values({ ...row, username }),
    remove: (write, id) => write.delete(userLike).where(eq(userLike.id, id)),
};

export const DISLIKES: List<Dislike> = {
    subject: 'dislike',
    stored: ({ stored }) => stored.dislikes,
    row: (id, fields) => ({ id, ...fields }),
    add: (write, username, row) => write.insert(userDislike).values({ ...row, username }),
    remove: (write, id) => write.delete(userDislike).where(eq(userDislike.id, id)),
};

function isSame(one: unknown, other: unknown): boolean {
    return JSON.stringify(one) === JSON.stringify(other);
}

/** A list as the changes made so far leave it, with the record of each. */
class Draft<Entry extends { id: number; name: string }> {
    readonly changes: Change[] = [];
    private readonly list: List<Entry>;
    private readonly stored: readonly Stored<Entry>[];
    private readonly why: string | undefined;
    private rows: readonly Entry[];
    private lastId: number;

    constructor(list: List<Entry>, snapshot: Snapshot, why: string | undefined) {
        this.list = list;
        this.stored = list.stored(snapshot);
        this.why = why;
        this.rows = this.stored.map(({ entry }) => entry);
        this.lastId = snapshot.lastIds[list.subject];
    }

    get ids(): number[] {
        return this.rows.map(({ id }) => id);
    }

    row(id: number): Entry {
        const row = this.rows.find((each) => each.id === id);
        if (row === undefined) {
            throw new Refused(404, `No such ${this.list.subject}`);
        }
        return row;
    }

    /** Adds a row at the end. */
    add(fields: Fields<Entry>): Entry {
        this.lastId += 1;
        const added = this.list.row(this.lastId, fields);
        this.rows = [...this.rows, added];
        this.record('add', added.id, null, fields);
        return added;
    }

    /** Sets the fields given and leaves the rest. */
    edit(id: number, fields: Partial<Fields<Entry>>): Entry {
        const was = this.row(id);
        const edited: Entry = { ...was, ...fields };
        if (isSame(edited, was)) {
            return was;
        }
        this.rows = this.rows.map((row) => (row.id === id ? edited : row));
        this.record('edit', id, was, edited);
        return edited;
    }

    remove(id: number): Entry {
        const removed = this.row(id);
        this.rows = this.rows.filter((row) => row.id !== id);
        this.record('remove', id, removed, null);
        return removed;
    }

    /**
     * Puts the list in the order of `ids`. Refused unless they are every row of it, each once: an order worked out from
     * a copy of the list that has since gained or lost a row is not applied.
     */
    reorder(ids: readonly number[]): readonly Entry[] {
        const before = this.ids;
        if (!isSame(ids.toSorted(byNumber), before.toSorted(byNumber))) {
            throw new Refused(409, 'ids must be every row of the list, each once');
        }
        if (!isSame(ids, before)) {
            this.rows = ids.map((id) => this.row(id));
            this.record('reorder', null, before, ids);
        }
        return this.rows;
    }

    /**
     * What stores the list as it now is. A row that differs, be it only in its place, is taken out and put back whole,
     * so that two rows can trade names, which no two may share even for a moment. Refuses a list with a name twice.
     */
    statements(write: Write, username: string): Statement[] {
        const { list, stored, rows } = this;
        if (new Set(rows.map(({ name }) => name)).size < rows.length) {
            throw new Refused(409, `Another ${list.subject} has that name`);
        }
        if (this.changes.length === 0) {
            return [];
        }
        const was = new Map(stored.map((row) => [row.entry.id, row]));
        const differing = rows
            .map((entry, position) => ({ entry, position }))
            .filter(({ entry, position }) => {
                const before = was.get(entry.id);
                return before?.position !== position || !isSame(before.entry, entry);
            });
        const staying = new Set(this.ids);
        const out = [
            ...stored.map(({ entry }) => entry.id).filter((id) => !staying.has(id)),
            ...differing.map(({ entry }) => entry.id).filter((id) => was.has(id)),
        ];
        return [
            ...out.map((id) => list.remove(write, id)),
            ...differing.map(({ entry, position }) => {
                const createdAt = was.get(entry.id)?.createdAt;
                return list.add(write, username, {
                    ...entry,
                    position,
                    ...(createdAt === undefined ? {} : { createdAt }),
                });
            }),
        ];
    }

    private record(what: string, subjectId: number | null, before: unknown, after: unknown): void {
        const { subject } = this.list;
        this.changes.push({ operation: `${subject}.${what}`, subject, subjectId, before, after, why: this.why });
    }
}

function byNumber(one: number, other: number): number {
    return one - other;
}

/** Does one operation on a list: whatever `alter` does to the draft, whose answer it answers. */
async function changeList<Entry extends { id: number; name: string }, Answer>(
    list: List<Entry>,
    database: Orm,
    actor: UserActor,
    why: string | undefined,
    alter: (draft: Draft<Entry>) => Answer,
): Promise<Answer> {
    return changeSettings(database, actor, (snapshot, write) => {
        const draft = new Draft(list, snapshot, why);
        const answer = alter(draft);
        return { changes: draft.changes, statements: draft.statements(write, actor.username), answer };
    });
}

/** Adds a row at the end of the list, and answers it. */
export async function addRow<Entry extends { id: number; name: string }>(
    list: List<Entry>,
    database: Orm,
    actor: UserActor,
    fields: Fields<Entry>,
    why?: string,
): Promise<Entry> {
    return changeList(list, database, actor, why, (draft) => draft.add(fields));
}

/**
 * Sets the fields given on a row and leaves the rest, and answers the row as it now is. Records nothing if none
 * differs.
 */
export async function editRow<Entry extends { id: number; name: string }>(
    list: List<Entry>,
    database: Orm,
    actor: UserActor,
    id: number,
    fields: Partial<Fields<Entry>>,
    why?: string,
): Promise<Entry> {
    return changeList(list, database, actor, why, (draft) => draft.edit(id, fields));
}

/** Removes a row, and answers what it was. The rows after it keep their order. */
export async function removeRow<Entry extends { id: number; name: string }>(
    list: List<Entry>,
    database: Orm,
    actor: UserActor,
    id: number,
    why?: string,
): Promise<Entry> {
    return changeList(list, database, actor, why, (draft) => draft.remove(id));
}

/** Puts the list in the order of `ids`, which must be every row of it, each once, and answers it. */
export async function reorderRows<Entry extends { id: number; name: string }>(
    list: List<Entry>,
    database: Orm,
    actor: UserActor,
    ids: readonly number[],
    why?: string,
): Promise<readonly Entry[]> {
    return changeList(list, database, actor, why, (draft) => draft.reorder(ids));
}

/**
 * Saves one row: the one with `id`, or a new one without it, and puts it just above the row `above` names when one is
 * given. Answers the row as it was, null for a new one, and as it now is.
 */
export async function saveRow<Entry extends { id: number; name: string }>(
    list: List<Entry>,
    database: Orm,
    actor: UserActor,
    row: { id: number; fields: Partial<Fields<Entry>> } | { id?: undefined; fields: Fields<Entry> },
    { above, why }: { above?: number | undefined; why?: string | undefined },
): Promise<{ was: Entry | null; now: Entry }> {
    return changeList(list, database, actor, why, (draft) => {
        const before = draft.ids;
        if (above !== undefined && (above === row.id || !before.includes(above))) {
            throw new Refused(404, `No other ${list.subject} has the id ${String(above)}`);
        }
        const was = row.id === undefined ? null : draft.row(row.id);
        const now = row.id === undefined ? draft.add(row.fields) : draft.edit(row.id, row.fields);
        if (above !== undefined) {
            const others = before.filter((id) => id !== now.id);
            draft.reorder(others.flatMap((id) => (id === above ? [now.id, id] : [id])));
        }
        return { was, now };
    });
}

/**
 * The decision to make the list `rows`, in their order, recorded as the changes that takes: a row of the list whose
 * id is not among theirs is removed, one that is and differs is edited, one with no id is added, and the order is set
 * last. This is how a whole list that was tried first is made (api/src/trial/).
 */
export function listChange<Entry extends { id: number; name: string }>(
    list: List<Entry>,
    snapshot: Snapshot,
    write: Write,
    username: string,
    rows: readonly { id?: number | undefined; fields: Fields<Entry> }[],
    why: string | undefined,
): Decided<undefined> {
    const draft = new Draft(list, snapshot, why);
    const kept = new Set(rows.map(({ id }) => id));
    for (const id of draft.ids.filter((each) => !kept.has(each))) {
        draft.remove(id);
    }
    draft.reorder(rows.map(({ id, fields }) => (id === undefined ? draft.add(fields) : draft.edit(id, fields)).id));
    return { changes: draft.changes, statements: draft.statements(write, username), answer: undefined };
}
