import { type Connection, momentOf } from '@news/shared';
import * as valibot from 'valibot';
import { accessOf, oauthHelpers } from './oauth';

// The apps a reader has connected, for them to see and end.

const METADATA = valibot.object({ app: valibot.string() });

/** The reader's connections, the latest first. An app connected from two places is two, each ended on its own. */
export async function readConnections(request: Request, env: Env, reader: string): Promise<Connection[]> {
    const helpers = oauthHelpers(request, env);
    const connections: Connection[] = [];
    let cursor: string | undefined;
    do {
        const { items, cursor: next } = await helpers.listUserGrants(reader, cursor === undefined ? {} : { cursor });
        for (const { id, scope, metadata, createdAt } of items) {
            const kept = valibot.safeParse(METADATA, metadata);
            connections.push({
                id,
                app: kept.success ? kept.output.app : 'An app',
                access: accessOf(scope),
                since: momentOf(new Date(createdAt * 1000)),
            });
        }
        cursor = next;
    } while (cursor !== undefined);
    return connections.toSorted((one, other) => other.since.localeCompare(one.since));
}

/**
 * Ends one of the reader's connections and every token it holds. Cloudflare's copies of the store can take a minute to
 * agree. Answers whether there was such a connection: another reader's is not one.
 */
export async function endConnection(request: Request, env: Env, reader: string, id: string): Promise<boolean> {
    const connections = await readConnections(request, env, reader);
    if (connections.every((connection) => connection.id !== id)) {
        return false;
    }
    await oauthHelpers(request, env).revokeGrant(id, reader);
    console.info({ event: 'mcp_disconnected', reader });
    return true;
}
