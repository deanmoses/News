import { describe, expect, it } from 'vitest';
import { itemId } from '../../src/pipeline/store';

describe(itemId, () => {
    it("is the first ten hex digits of the link's SHA-1", async () => {
        await expect(itemId('https://example.com/a')).resolves.toBe('c4ed1c218d');
    });
});
