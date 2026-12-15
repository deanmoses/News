import { eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { type ReaderActor, changeRow } from './changes';

// The text about a reader: what the scorer is told of them before their lists, in plain English.

/** The text about `reader`; null when they have none. */
export async function readAbout(database: Orm, reader: string): Promise<string | null> {
    const { aboutReader } = schema;
    const row = await database
        .select({ body: aboutReader.body })
        .from(aboutReader)
        .where(eq(aboutReader.username, reader))
        .get();
    return row?.body ?? null;
}

/**
 * Makes `about` the text about the reader, or takes it away when that is null, and answers it. Records nothing if it
 * is what the text was.
 */
export async function setAbout(
    database: Orm,
    actor: ReaderActor,
    about: string | null,
    why?: string,
): Promise<{ about: string | null }> {
    const { aboutReader, settingsChange } = schema;
    const before = await readAbout(database, actor.reader);
    if (about === before) {
        return { about };
    }
    await database.batch([
        about === null
            ? database.delete(aboutReader).where(eq(aboutReader.username, actor.reader))
            : database
                  .insert(aboutReader)
                  .values({ username: actor.reader, body: about })
                  .onConflictDoUpdate({ target: aboutReader.username, set: { body: about, updatedAt: schema.NOW } }),
        database.insert(settingsChange).values(
            changeRow(actor, {
                operation: about === null ? 'about.remove' : 'about.set',
                subject: 'about',
                subjectId: null,
                before: before === null ? null : { about: before },
                after: about === null ? null : { about },
                why,
            }),
        ),
    ]);
    return { about };
}
