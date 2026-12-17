import { beforeEach, describe, expect, it } from 'vitest';
import { callAsUser } from '../helpers';
import { item, sources, write } from '../reading-view';
import { countingTrips } from '../trips';

// Each trip to the database took 45 ms in production when it was measured, whatever was asked, so what makes the reading
// view slow is how many it makes one after another. A query that needs the answer of another goes in the batch of
// scoredRows(), or asks for both in one.

describe('GET /api/reading-view', () => {
    beforeEach(async () => {
        await sources();
        await item('aaaaaaaaa1', 1, 90);
        await item('aaaaaaaaa2', 1, 20);
        await write('PUT', { ids: ['aaaaaaaaa2'], state: 'read' });
    });

    it('waits for the database once: for who is asking and everything else together', async () => {
        const { DB, trips, calls } = countingTrips();
        const response = await callAsUser('/api/reading-view', {}, 'ada', { DB });

        expect(response.status).toBe(200);
        expect(trips()).toBe(1);
        // At most six are out at once and the rest queue, so one more is not free. Ask for what is new in a batch.
        expect(calls()).toBeLessThanOrEqual(16);
    });
});
