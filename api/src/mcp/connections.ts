import { type Connection, momentOf } from '@news/shared';
import * as valibot from 'valibot';
import { accessOf, oauthHelpers, UNUSED_SECONDS } from './oauth';

// The apps a user has connected, for them to see and end.

const METADATA = valibot.object({ app: valibot.string() });
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The site an app was sent back to once let in, or null when that was a program on the user's computer. */
function siteOf(redirectUri: string | undefined): string | null {
    const host = redirectUri === undefined ? '' : new URL(redirectUri).hostname;
    return host === '' || LOOPBACK.has(host) ? null : host;
}

/** The user's connections, the latest first. An app has one, which connecting it again replaces (approve.ts). */
export async function readConnections(request: Request, env: Env, username: string): Promise<Connection[]> {
    const helpers = oauthHelpers(request, env);
    const connections: Connection[] = [];
    let cursor: string | undefined;
    do {
        const { items, cursor: next } = await helpers.listUserGrants(username, cursor === undefined ? {} : { cursor });
        for (const { id, scope, metadata, createdAt, expiresAt = 0, redirectUri } of items) {
            const kept = valibot.safeParse(METADATA, metadata);
            connections.push({
                id,
                app: kept.success ? kept.output.app : 'An app',
                access: accessOf(scope),
                since: momentOf(new Date(createdAt * 1000)),
                site: siteOf(redirectUri),
                // Each renewal puts the end off by the same length of time, so the end says when the last one was. Until
                // the first, the end is sooner.
                lastUsed: momentOf(new Date(Math.max(createdAt, expiresAt - UNUSED_SECONDS) * 1000)),
            });
        }
        cursor = next;
    } while (cursor !== undefined);
    return connections.toSorted((one, other) => other.since.localeCompare(one.since));
}

/**
 * Ends one of the user's connections and every token it holds. Cloudflare's copies of the store can take a minute to
 * agree. Answers whether there was such a connection: another user's is not one.
 */
export async function endConnection(request: Request, env: Env, username: string, id: string): Promise<boolean> {
    const connections = await readConnections(request, env, username);
    if (connections.every((connection) => connection.id !== id)) {
        return false;
    }
    await oauthHelpers(request, env).revokeGrant(id, username);
    console.info({ event: 'mcp_disconnected', username });
    return true;
}
