import { env } from 'cloudflare:workers';

/** Runs statements one at a time, in order, as `wrangler d1 execute --file` runs a script's. */
export async function run(statements: readonly string[]): Promise<void> {
    for (const statement of statements) {
        await env.DB.prepare(statement).run();
    }
}

/** The rows a query answers, typed as the caller expects them. */
export async function rows<T>(query: string): Promise<T[]> {
    const { results } = await env.DB.prepare(query).all<T>();
    return results;
}
