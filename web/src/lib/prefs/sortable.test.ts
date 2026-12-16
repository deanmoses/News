import { describe, expect, it } from 'vitest';
import { landing, moved } from './sortable.ts';

// A short row, a tall one and another short one.
const BOXES = [
    { top: 0, height: 20 },
    { top: 20, height: 100 },
    { top: 120, height: 20 },
];

describe('where a dragged row lands', () => {
    it.for([
        { name: 'where it was, when it has hardly moved', from: 0, by: 10, to: 0 },
        { name: 'under a tall row once past its middle', from: 0, by: 51, to: 1 },
        { name: 'at the end', from: 0, by: 500, to: 2 },
        { name: 'over a tall row once past its middle', from: 2, by: -51, to: 1 },
        { name: 'at the start', from: 2, by: -500, to: 0 },
        { name: 'one place down, for a tall row', from: 1, by: 11, to: 2 },
        { name: 'one place up, for a tall row', from: 1, by: -11, to: 0 },
    ])('is $name', ({ from, by, to }) => {
        expect(landing(BOXES, from, by)).toBe(to);
    });
});

describe('moving a row', () => {
    it('keeps the order of the rest', () => {
        expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toStrictEqual(['b', 'c', 'a', 'd']);
        expect(moved(['a', 'b', 'c', 'd'], 3, 1)).toStrictEqual(['a', 'd', 'b', 'c']);
    });
});
