import { env } from 'cloudflare:workers';

/**
 * The database, with `meanwhile` done just before the first write made through it: after whoever is given it has read
 * what it decides by, and before it stores what it decided. So two changes collide every time, not only when timing
 * has them do so. `meanwhile` is to use another handle on the database.
 *
 * @param times - How many writes it is done before: the first alone, unless it says.
 */
export function interrupted(meanwhile: () => Promise<unknown>, times = 1): D1Database {
    let isWriting = false;
    let left = times;
    const { DB } = env;
    const prepare = (sql: string): D1PreparedStatement => {
        isWriting ||= /^\s*(?:insert|update|delete)\b/iv.test(sql);
        return DB.prepare(sql);
    };
    const batch = async <T>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> => {
        const isWrite = isWriting;
        isWriting = false;
        if (isWrite && left > 0) {
            left -= 1;
            await meanwhile();
        }
        return DB.batch<T>(statements);
    };
    return new Proxy(DB, {
        get: (target, key) => {
            if (key === 'prepare') {
                return prepare;
            }
            if (key === 'batch') {
                return batch;
            }
            const value: unknown = Reflect.get(target, key, target);
            return value;
        },
    });
}
