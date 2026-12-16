import type { BatchItem } from 'drizzle-orm/batch';
import { type Orm, schema } from '../db';
import { type Actor, type Change, Refused, changeRow } from './changes';
import { type Snapshot, readSnapshot } from './read';

// How every change to the settings is stored. D1 has no transaction that code can decide things inside, only a batch
// whose statements are stored together or not at all. So an operation reads everything first, decides, and stores it in
// one batch, and that batch fails if any setting, of anyone's, has changed since the read. Then it starts again.

/**
 * How often an operation is begun again before it is given up. Each time, some other change was stored, so this is how
 * many can arrive at once: Claude may send a dozen tool calls together.
 */
const TRIES = 20;

/** What the database says when the number a change would have in the record is taken. */
const TAKEN = 'UNIQUE constraint failed: settings_change.id';

export type Statement = BatchItem<'sqlite'>;

/** What statements are made with. Lint lets nothing else write to the settings, so keep the name `write` for it. */
export type Write = Pick<Orm, 'delete' | 'insert' | 'select' | 'update'>;

/** What an operation decided. */
export interface Decided<Answer> {
    /** The changes to record, in order; none when the settings are already as asked, and nothing is stored. */
    changes: readonly Change[];
    /** What makes those changes. */
    statements: readonly Statement[];
    /** What is stored with them that is no setting. */
    alongside?: readonly Statement[];
    answer: Answer;
}

/** The decision to change nothing, since the settings are already as asked. */
export function unchanged<Answer>(answer: Answer): Decided<Answer> {
    return { changes: [], statements: [], answer };
}

/**
 * Does one operation on the settings, all or nothing, whatever else is changing them. The only way to change one.
 *
 * Each change takes the next number in the record, `settings_change`, after the last there was when the settings were
 * read. Should another change have taken it, the batch fails whole and `decide` is asked again about the settings as
 * they now are. So what a change records as `before` is what was there.
 *
 * @param decide - Works out the change from the settings as they are, or throws Refused. It may be called several times,
 * so it does nothing else, and it is not async because all it may go by is what it is given.
 */
export async function changeSettings<Answer>(
    database: Orm,
    actor: Actor,
    decide: (snapshot: Snapshot, write: Write) => Decided<Answer>,
): Promise<Answer> {
    for (let tries = 0; tries < TRIES; tries += 1) {
        const snapshot = await readSnapshot(database, actor.username);
        const { changes, statements, alongside = [], answer } = decide(snapshot, database);
        if (changes.length === 0 && statements.length > 0) {
            throw new Error('An operation would change a setting and record nothing');
        }
        // The records go first, so that a collision is found before any statement fails for what the other change did.
        const records = changes.map((change, index) =>
            database
                .insert(schema.settingsChange)
                .values({ ...changeRow(actor, change), id: snapshot.lastIds.change + 1 + index }),
        );
        const [first, ...rest]: Statement[] = [...records, ...statements, ...alongside];
        if (first === undefined) {
            return answer;
        }
        try {
            await database.batch([first, ...rest]);
            return answer;
        } catch (error) {
            if (!String(error).includes(TAKEN)) {
                throw error;
            }
        }
    }
    throw new Refused(409, 'The settings are being changed by too much else at once. Try again.');
}
