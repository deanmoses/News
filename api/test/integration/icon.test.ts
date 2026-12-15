import { beforeEach, describe, expect, it } from 'vitest';
import { callAsReader } from '../helpers';
import { sources } from '../reading-view';

describe('GET /api/icon/:host', () => {
    beforeEach(async () => sources());

    it("serves a site's icon as an image the browser may keep", async () => {
        const response = await callAsReader('/api/icon/paper.example');

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('image/png');
        expect(response.headers.get('cache-control')).toBe('private, max-age=604800');
        await expect(response.bytes()).resolves.toStrictEqual(Uint8Array.fromBase64('iVBORw0KGgo='));
    });

    it.each(['show.example', 'unknown.example'])('answers 404 for %s, which has none', async (host) => {
        const response = await callAsReader(`/api/icon/${host}`);

        expect(response.status).toBe(404);
    });
});
