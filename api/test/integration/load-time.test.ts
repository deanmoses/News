import { describe, expect, it, vi } from 'vitest';
import { ORIGIN, call, callAsUser } from '../helpers';

const TIME = { how: 'reload', page: 50, asked: 60.5, answered: 200, server: 100, shown: 250 };

function report(body: unknown): RequestInit<IncomingRequestCfProperties> {
    return { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify(body) };
}

describe('POST /api/load-time', () => {
    it('writes how long the reading view took to the log, and not for whom', async () => {
        const log = vi.spyOn(console, 'log').mockReturnValue();
        const response = await callAsUser('/api/load-time', report(TIME));

        expect(response.status).toBe(204);
        expect(log.mock.calls).toStrictEqual([[{ event: 'load_time', ...TIME }]]);
    });

    it('refuses anything else, and anyone not logged in', async () => {
        const wrong = await callAsUser('/api/load-time', report({ ...TIME, shown: 'soon' }));
        const stranger = await call('/api/load-time', report(TIME));

        expect(wrong.status).toBe(400);
        expect(stranger.status).toBe(401);
    });
});
