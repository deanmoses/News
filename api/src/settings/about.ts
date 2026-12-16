import { eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { type UserActor, changeRow } from './changes';

// The text about a user: what the scorer is told of them before their lists, in plain English.

/** The text about `username`; null when they have none. */
export async function readAbout(database: Orm, username: string): Promise<string | null> {
    const { aboutUser } = schema;
    const row = await database
        .select({ body: aboutUser.body })
        .from(aboutUser)
        .where(eq(aboutUser.username, username))
        .get();
    return row?.body ?? null;
}

/**
 * Makes `about` the text about the user, or takes it away when that is null, and answers it. Records nothing if it
 * is what the text was.
 */
export async function setAbout(
    database: Orm,
    actor: UserActor,
    about: string | null,
    why?: string,
): Promise<{ about: string | null }> {
    const { aboutUser, settingsChange } = schema;
    const before = await readAbout(database, actor.username);
    if (about === before) {
        return { about };
    }
    await database.batch([
        about === null
            ? database.delete(aboutUser).where(eq(aboutUser.username, actor.username))
            : database
                  .insert(aboutUser)
                  .values({ username: actor.username, body: about })
                  .onConflictDoUpdate({ target: aboutUser.username, set: { body: about, updatedAt: schema.NOW } }),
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
