import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import { HEALTH } from './health.ts';

describe('HEALTH', () => {
    it('accepts a healthy answer', () => {
        expect(valibot.parse(HEALTH, { ok: true })).toStrictEqual({ ok: true });
    });

    it('refuses anything else', () => {
        expect(valibot.safeParse(HEALTH, { ok: false }).success).toBe(false);
    });
});
