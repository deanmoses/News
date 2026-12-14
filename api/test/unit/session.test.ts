import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import { readSigned, sign } from '../../src/auth/session';

const ENV = { SESSION_SECRET: 'unit-test-secret' };
const SESSION = { name: 'session', payload: valibot.object({ name: valibot.string() }) };

function withCookie(value: string): Request {
    return new Request('http://localhost/', { headers: { cookie: `other=1; session=${value}` } });
}

describe(readSigned, () => {
    it('reads back what was signed', async () => {
        const value = await sign(ENV, { name: 'ada', exp: Date.now() + 60_000 });

        await expect(readSigned(withCookie(value), ENV, SESSION)).resolves.toStrictEqual({ name: 'ada' });
    });

    it('refuses a cookie signed with another secret', async () => {
        const value = await sign({ SESSION_SECRET: 'another-secret' }, { name: 'ada', exp: Date.now() + 60_000 });

        await expect(readSigned(withCookie(value), ENV, SESSION)).resolves.toBeNull();
    });

    it('refuses a signed payload of the wrong shape', async () => {
        const value = await sign(ENV, { name: 42, exp: Date.now() + 60_000 });

        await expect(readSigned(withCookie(value), ENV, SESSION)).resolves.toBeNull();
    });
});

describe(sign, () => {
    it('refuses to sign without a secret', async () => {
        await expect(sign({ SESSION_SECRET: '' }, { exp: 0 })).rejects.toThrow('SESSION_SECRET is not set');
    });
});
