import { eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import type { UserActor } from './changes';
import { type Decided, type Write, changeSettings, unchanged } from './save';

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

/** The decision to make `about` the text about the user in place of `before`. */
export function aboutChange(
    write: Write,
    username: string,
    before: string | null,
    about: string | null,
    why: string | undefined,
): Decided<{ about: string | null }> {
    const { aboutUser } = schema;
    if (about === before) {
        return unchanged({ about });
    }
    return {
        changes: [
            {
                operation: about === null ? 'about.remove' : 'about.set',
                subject: 'about',
                subjectId: null,
                before: before === null ? null : { about: before },
                after: about === null ? null : { about },
                why,
            },
        ],
        statements: [
            about === null
                ? write.delete(aboutUser).where(eq(aboutUser.username, username))
                : write
                      .insert(aboutUser)
                      .values({ username, body: about })
                      .onConflictDoUpdate({ target: aboutUser.username, set: { body: about, updatedAt: schema.NOW } }),
        ],
        answer: { about },
    };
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
    return changeSettings(database, actor, ({ settings }, write) =>
        aboutChange(write, actor.username, settings.about, about, why),
    );
}
