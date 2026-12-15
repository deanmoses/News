import type { TokenScope } from '@news/shared';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { orm, schema } from '../db';
import { sha256 } from './hash';

// Access tokens: how something that is not a browser acts as a user. A script, a coding session or another service
// sends one as `Authorization: Bearer <token>`. api/scripts/token.ts makes and revokes them; the database holds only
// each one's hash, so a token cannot be read back from it.

/** SQLite's clock an hour ago, in the format the timestamp columns hold. */
const AN_HOUR_AGO = sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')`;

/**
 * Whose token a request carries, what it may do and what it is called, or null when it carries none that works: no such token, or one
 * past its last day. Notes that the token was used, at most once an hour, so that reads do not each cost a write.
 */
export async function tokenAccess(
    request: Request,
    env: Pick<Env, 'DB'>,
): Promise<{ name: string; scope: TokenScope; tokenName: string } | null> {
    const { token } = /^Bearer (?<token>\S+)$/v.exec(request.headers.get('authorization') ?? '')?.groups ?? {};
    if (token === undefined) {
        return null;
    }
    const { accessToken } = schema;
    const digest = await sha256(token);
    const isThisToken = eq(accessToken.tokenHash, digest.toHex());
    const database = orm(env.DB);
    const found = await database
        .select({ name: accessToken.username, scope: accessToken.scope, tokenName: accessToken.name })
        .from(accessToken)
        .where(and(isThisToken, or(isNull(accessToken.expiresAt), gt(accessToken.expiresAt, schema.NOW))))
        .get();
    if (found === undefined) {
        return null;
    }
    await database
        .update(accessToken)
        .set({ lastUsedAt: schema.NOW })
        .where(and(isThisToken, or(isNull(accessToken.lastUsedAt), lt(accessToken.lastUsedAt, AN_HOUR_AGO))));
    return found;
}
