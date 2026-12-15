import { OAuthAuthorizationServer, type OAuthHelpers, OAuthResourceServer } from '@cloudflare/workers-oauth-provider';
import { AUTHORIZE_PATH, MCP_PATH, type TokenScope } from '@news/shared';
import { eq } from 'drizzle-orm';
import { orm, schema } from '../db';
import { answerMcp } from './server';

// Who may use the MCP endpoint. An app such as Claude is let in by OAuth: it sends the reader to the approval page
// (approve.ts), where they sign in with their passkey, and is given tokens that work at the endpoint and nowhere else.
// The library owns the protocol, the tokens and their storage; here is only how it is set up.

/** What a token may do, as OAuth names it. What a reader may do is the app's to say, and never a scope. */
const SCOPES = { read: 'news:read', write: 'news:write' } as const;

/** A connection ends when it has gone unused this long. Claude asks for a new token each time it has been an hour. */
const UNUSED_SECONDS = 90 * 24 * 60 * 60;

/** What a connection keeps besides whose it is and its scopes. */
export interface ConnectionProps {
    /** What the app calls itself, which a change it makes is recorded under. */
    app: string;
}

interface Roles {
    /** Lets apps in: discovery, the token endpoint, and the helpers the approval page uses. */
    authorization: OAuthAuthorizationServer<Env>;
    /** Guards the endpoint: turns away a request without a good token, and says where to get one. */
    resource: OAuthResourceServer<Env, ConnectionProps>;
}

/** The scopes of a connection with `access`. */
export function scopesOf(access: TokenScope): string[] {
    return access === 'full' ? [SCOPES.read, SCOPES.write] : [SCOPES.read];
}

/** What a connection with `scopes` may do. */
export function accessOf(scopes: readonly string[]): TokenScope {
    return scopes.includes(SCOPES.write) ? 'full' : 'read';
}

function rolesAt(origin: string): Roles {
    const address = `${origin}${MCP_PATH}`;
    const authorization = new OAuthAuthorizationServer<Env>({
        issuer: origin,
        resources: [address],
        scopesSupported: Object.values(SCOPES),
        authorizeEndpoint: AUTHORIZE_PATH,
        // An app says who it is by the address of a document on its own domain, which the approval page shows. The
        // older way, where any app registers itself under any name, stays off.
        clientIdMetadataDocumentEnabled: true,
        refreshTokenTTL: UNUSED_SECONDS,
        refreshTokenIdleTTL: UNUSED_SECONDS,
    });
    const resource = new OAuthResourceServer<Env, ConnectionProps>({
        // No scopes are named as required: the reader picks them on the approval page, whatever the app asked for.
        resourceMetadata: { resource: address, authorization_servers: [origin], resource_name: 'Mo News' },
        validateToken: (env) => async (audience, token) => {
            const valid = await authorization.validateToken(audience, token, env);
            // Whether the reader is still one is asked every time, so removing them ends their connections at once.
            return valid?.userId !== undefined && (await isUser(env, valid.userId)) ? valid : null;
        },
        handler: {
            fetch: async (request, env, { auth, props }) => {
                if (auth.userId === undefined) {
                    throw new Error('A valid token names nobody');
                }
                return answerMcp(request, {
                    env,
                    actor: { reader: auth.userId, via: 'token', tokenName: props.app },
                    access: accessOf(auth.scope),
                });
            },
        },
    });
    return { authorization, resource };
}

const ROLES = new Map<string, Roles>();

/**
 * The two roles at the origin a request came to: the site's own, or one of local development's. Tokens are bound to
 * the address they were given for, so each origin has its own.
 */
export function oauth(request: Request, env: Pick<Env, 'LOCAL_ORIGINS' | 'SITE_ORIGIN'>): Roles {
    const { origin: asked } = new URL(request.url);
    const origin = env.LOCAL_ORIGINS.split(',').includes(asked) ? asked : env.SITE_ORIGIN;
    const roles = ROLES.get(origin) ?? rolesAt(origin);
    ROLES.set(origin, roles);
    return roles;
}

/** The library's helpers, for the approval page and the list of connections. */
export function oauthHelpers(request: Request, env: Env): OAuthHelpers {
    return oauth(request, env).authorization.getOAuthApi(env);
}

export async function isUser(env: Pick<Env, 'DB'>, username: string): Promise<boolean> {
    const { user } = schema;
    const found = await orm(env.DB)
        .select({ username: user.username })
        .from(user)
        .where(eq(user.username, username))
        .get();
    return found !== undefined;
}
