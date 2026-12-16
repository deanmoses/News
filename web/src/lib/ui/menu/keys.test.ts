import { describe, expect, it } from 'vitest';
import { itemAfter } from './keys.ts';

describe(itemAfter, () => {
    it.each([
        { key: 'ArrowDown', at: -1, to: 0 },
        { key: 'ArrowDown', at: 0, to: 1 },
        { key: 'ArrowDown', at: 2, to: 0 },
        { key: 'ArrowUp', at: -1, to: 2 },
        { key: 'ArrowUp', at: 0, to: 2 },
        { key: 'ArrowUp', at: 2, to: 1 },
        { key: 'Home', at: 2, to: 0 },
        { key: 'End', at: 0, to: 2 },
        { key: 'Tab', at: 0, to: null },
    ])('goes from $at to $to of three on $key', ({ key, at, to }) => {
        expect(itemAfter(key, at, 3)).toBe(to);
    });

    it('goes nowhere in a menu with nothing in it', () => {
        expect(itemAfter('ArrowDown', -1, 0)).toBeNull();
    });
});
