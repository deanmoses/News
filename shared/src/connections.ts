import * as valibot from 'valibot';

// What connecting another app, such as Claude, to the MCP endpoint takes: docs/mcp.md is the guide.

/** Where an MCP client connects. A token is bound to this address, so changing it disconnects everyone. */
export const MCP_PATH = '/mcp';
/** The approval page, which the app being connected sends the reader to. */
export const AUTHORIZE_PATH = '/oauth/authorize';

/** An app the reader let in, which acts as them until they disconnect it or it goes unused. */
export const CONNECTION = valibot.object({
    id: valibot.string(),
    /** What the app calls itself. */
    app: valibot.string(),
    /** Whether it only reads, or may also change what the reader could. */
    access: valibot.picklist(['read', 'full']),
    /** When it was let in, as `2001-06-15T12:34:56.789Z`. */
    since: valibot.string(),
});
export type Connection = valibot.InferOutput<typeof CONNECTION>;

/** What `GET /api/connections` answers: the reader's own, the latest first. */
export const CONNECTIONS = valibot.object({ connections: valibot.array(CONNECTION) });
export type Connections = valibot.InferOutput<typeof CONNECTIONS>;
