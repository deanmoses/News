import { HEALTH } from '@news/shared';
import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import { call } from '../helpers';

describe('GET /api/health', () => {
    it('answers in the shape shared/ promises', async () => {
        const response = await call('/api/health');

        expect(response.status).toBe(200);
        expect(valibot.parse(HEALTH, await response.json())).toStrictEqual({ ok: true });
    });
});
