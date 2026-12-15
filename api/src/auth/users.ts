import { and, eq, isNull } from 'drizzle-orm';
import { orm, schema } from '../db';

/** Whether the name is a user's who has not been removed. Asked on every request, so that removing one takes hold at once. */
export async function isUser(env: Pick<Env, 'DB'>, username: string): Promise<boolean> {
    const { user } = schema;
    const found = await orm(env.DB)
        .select({ username: user.username })
        .from(user)
        .where(and(eq(user.username, username), isNull(user.removedAt)))
        .get();
    return found !== undefined;
}
