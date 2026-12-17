import { describe, expect, it } from 'vitest';
import { clustersOf, onePerCluster, versionIds } from '../../src/reading-view/clusters';

const ROWS = [
    { id: 'b', clusterId: 1 },
    { id: 'c', clusterId: null },
    { id: 'a', clusterId: 1 },
    { id: 'd', clusterId: null },
    { id: 'e', clusterId: 2 },
];

describe(onePerCluster, () => {
    it('keeps the first version there is of each, where it was, and every item in none', () => {
        expect(onePerCluster(ROWS).map(({ id }) => id)).toStrictEqual(['b', 'c', 'd', 'e']);
    });
});

describe(versionIds, () => {
    it('names every version, in one order whichever is asked about', () => {
        expect(ROWS.map(versionIds(ROWS))).toStrictEqual([['a', 'b'], ['c'], ['a', 'b'], ['d'], ['e']]);
    });
});

describe(clustersOf, () => {
    it('names each cluster once', () => {
        expect(clustersOf(ROWS)).toStrictEqual([1, 2]);
    });
});
