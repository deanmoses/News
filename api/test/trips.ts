import { env } from 'cloudflare:workers';

const ASKS = new Set(['all', 'first', 'raw', 'run']);

/**
 * A database that counts the trips made to it, one after another: what is asked together is one. `calls` is how many calls
 * they were made of, a batch being one.
 */
export function countingTrips(): { DB: D1Database; trips: () => number; calls: () => number } {
    let trips = 0;
    let calls = 0;
    let asking = 0;
    let all = Promise.withResolvers<null>();
    const statements = new WeakMap<object, D1PreparedStatement>();

    /** Answers once everything asked meanwhile has been, so that what is asked next is another trip. */
    async function trip<Answer>(ask: () => Promise<Answer>): Promise<Answer> {
        if (asking === 0) {
            trips += 1;
            all = Promise.withResolvers<null>();
        }
        const { promise, resolve } = all;
        asking += 1;
        calls += 1;
        try {
            return await ask();
        } finally {
            asking -= 1;
            if (asking === 0) {
                resolve(null);
            }
            await promise;
        }
    }

    function counted(statement: D1PreparedStatement): D1PreparedStatement {
        const proxy = new Proxy(statement, {
            get(target, name) {
                const method: unknown = Reflect.get(target, name);
                if (typeof method !== 'function') {
                    return method;
                }
                return (...values: unknown[]): unknown => {
                    if (name === 'bind') {
                        return counted(target.bind(...values));
                    }
                    const ask = async (): Promise<unknown> => Reflect.apply(method, target, values) as unknown;
                    return ASKS.has(String(name)) ? trip(ask) : ask();
                };
            },
        });
        statements.set(proxy, statement);
        return proxy;
    }

    const DB = new Proxy(env.DB, {
        get(target, name) {
            if (name === 'prepare') {
                return (query: string) => counted(target.prepare(query));
            }
            if (name === 'batch') {
                return async (list: D1PreparedStatement[]) =>
                    trip(async () => target.batch(list.map((each) => statements.get(each) ?? each)));
            }
            return Reflect.get(target, name) as unknown;
        },
    });
    return { DB, trips: () => trips, calls: () => calls };
}
