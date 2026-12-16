import type { Source, SourceKind, SourcePriority } from '@news/shared';
import { KINDS } from '#lib/kinds.ts';

/** A source as the user knows it: one name, however many feeds go by it. */
interface Named {
    name: string;
    /** What each of its feeds is of, when it has several; empty when it has one. */
    sections: string[];
}

/** The sources of one kind that the user regards alike. */
interface Group {
    label: string;
    sources: Named[];
}

/** The sources of one kind, in their groups. */
export interface KindGroups {
    kind: SourceKind;
    label: string;
    groups: Group[];
}

const PRIORITIES: readonly { priority: SourcePriority; label: string }[] = [
    { priority: 'always shown', label: 'Always shown' },
    { priority: 'favorite', label: 'Favorites' },
    { priority: 'normal', label: 'Others' },
];

/** Words a title leaves in small letters, but for its first. */
const SMALL_WORDS = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to']);

/** The sources the user follows, by kind and then by how they regard them. No kind and no group is empty. */
export function followed(sources: readonly Source[]): KindGroups[] {
    const active = sources.filter((source) => source.active);
    return KINDS.map(({ kind, label }) => ({
        kind,
        label,
        groups: PRIORITIES.map(({ priority, label: regarded }) => ({
            label: regarded,
            sources: named(active.filter((source) => source.kind === kind && source.priority === priority)),
        })).filter((group) => group.sources.length > 0),
    })).filter(({ groups }) => groups.length > 0);
}

/** The feeds as one source for each name, in the order of the alphabet. */
function named(feeds: readonly Source[]): Named[] {
    return [...Map.groupBy(feeds, ({ name }) => name)]
        .map(([name, its]) => ({ name, sections: sectionsOf(its.map(({ feedUrl }) => feedUrl)) }))
        .toSorted((one, other) => byName(one.name, other.name));
}

/**
 * What each of a source's several feeds is of. Nothing stores it, so it is read from the first part of their paths that
 * is not the same in all: `/tea-and-cake/rss.xml` beside `/boats/rss.xml` is "Tea and Cake". Feeds whose paths do not
 * tell them apart are given by their addresses.
 */
function sectionsOf(addresses: readonly string[]): string[] {
    if (addresses.length < 2) {
        return [];
    }
    const paths = addresses.map((address) => new URL(address).pathname.split('/').filter((part) => part !== ''));
    const longest = Math.max(...paths.map((path) => path.length));
    const differing = Array.from({ length: longest }, (_unused, index) => paths.map((path) => path[index])).find(
        (parts) => new Set(parts).size > 1,
    );
    return addresses
        .map((address, index) => {
            const part = differing?.[index];
            return part === undefined ? address.replace(/^https?:\/\//v, '') : titled(part);
        })
        .toSorted(byName);
}

/** A part of a path as a title: `tea-and-cake` is "Tea and Cake". */
function titled(part: string): string {
    return part
        .split(/[\-_]+/v)
        .filter((word) => word !== '')
        .map((word, index) =>
            index > 0 && SMALL_WORDS.has(word) ? word : `${word.charAt(0).toUpperCase()}${word.slice(1)}`,
        )
        .join(' ');
}

/** Alphabetical order, in which "The Canal" is under C. */
function byName(one: string, other: string): number {
    return filedAs(one).localeCompare(filedAs(other), 'en');
}

function filedAs(name: string): string {
    return name.replace(/^the\s+/iv, '');
}
