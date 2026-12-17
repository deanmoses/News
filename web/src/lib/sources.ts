import { ALL_SOURCES, API, type SharedSource, type SourceKind, type SourcePriority } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import { KINDS } from '#lib/kinds.ts';
import { displayName } from '#lib/people.ts';

/** Some sources of one kind, under a heading when they have one of their own. */
interface Group {
    label: string | null;
    sources: SharedSource[];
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

/** How many of those who follow a source are named before the rest are a number. */
const NAMED = 3;

/** Words a title leaves in small letters, but for its first. */
const SMALL_WORDS = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to']);

/**
 * Every source, for the page of those the user follows or the one to add more on, which is where a user who follows nothing
 * yet goes from the first. They are for users alone to see, so anyone else is sent to log in.
 */
export async function loadSources(following: boolean): Promise<{ sources: SharedSource[] }> {
    const answer = await getJson(API.sources, ALL_SOURCES);
    if (answer === null) {
        redirect(307, '/login');
    }
    const { sources } = answer;
    if (following && sources.every((source) => !source.following)) {
        redirect(307, '/sources/add');
    }
    return { sources };
}

/** The sources the user follows, by kind and then by how they regard them. No kind and no group is empty. */
export function followed(sources: readonly SharedSource[]): KindGroups[] {
    return byKind(
        sources.filter(({ following }) => following),
        (its) => {
            const groups = PRIORITIES.map(({ priority, label }) => ({
                label,
                sources: its
                    .filter((source) => source.priority === priority)
                    .toSorted((one, other) => byName(one.name, other.name)),
            })).filter((group) => group.sources.length > 0);
            // Those the user regards all alike, as nothing in particular, are a plain list.
            return groups.map((group) =>
                groups.length === 1 && group.label === 'Others' ? { ...group, label: null } : group,
            );
        },
    );
}

/** The sources the user does not follow, by kind, in the order they came. */
export function notFollowed(sources: readonly SharedSource[]): KindGroups[] {
    return byKind(sources.filter(({ following }) => !following));
}

/** Sources by kind, each kind in alphabetical order. */
export function alphabetical(sources: readonly SharedSource[]): KindGroups[] {
    return byKind(sources.toSorted((one, other) => byName(one.name, other.name)));
}

/**
 * The sources that hold every word of `query`, by kind, in the order they came. A word is looked for in
 * the source's name and description, what its kind is called and the names of those who follow it. No kind is empty.
 */
export function matching(sources: readonly SharedSource[], query: string): KindGroups[] {
    const words = query
        .toLowerCase()
        .split(/\s+/v)
        .filter((word) => word !== '');
    return byKind(
        sources.filter((source) => {
            const kind = KINDS.find((each) => each.kind === source.kind)?.label;
            const told = [source.name, source.description, kind, ...source.followedBy].join('\n').toLowerCase();
            return words.every((word) => told.includes(word));
        }),
    );
}

function byKind(
    sources: readonly SharedSource[],
    groupsOf: (its: SharedSource[]) => Group[] = (its) => [{ label: null, sources: its }],
): KindGroups[] {
    return KINDS.map(({ kind, label }) => ({ kind, label, its: sources.filter((source) => source.kind === kind) }))
        .filter(({ its }) => its.length > 0)
        .map(({ kind, label, its }) => ({ kind, label, groups: groupsOf(its) }));
}

/**
 * Who follows a source, the user among them first: "You, Ada, Grace +7". Empty when nobody else does, since the source's
 * button says whether the user does.
 */
export function followersOf({ following, followedBy }: SharedSource): string {
    if (followedBy.length === 0) {
        return '';
    }
    const everyone = [...(following ? ['You'] : []), ...followedBy.map((username) => displayName(username))];
    const rest = everyone.length - NAMED;
    return `${everyone.slice(0, NAMED).join(', ')}${rest > 0 ? ` +${String(rest)}` : ''}`;
}

/** What tells one source from another: a magazine and its podcast may share a name. */
export function keyOf({ kind, name }: SharedSource): string {
    return `${kind} ${name}`;
}

/** What each of a source's several feeds is of, in alphabetical order. Empty for a source with one feed. */
export function sectionsOf(addresses: readonly string[]): string[] {
    return addresses.length < 2 ? [] : sectionNames(addresses).toSorted(byName);
}

/** Each feed of a source with a name of its own: the source's, and its section where there are several. */
export function feedNames({ name, feedUrls }: SharedSource): { name: string; feedUrl: string }[] {
    const sections = feedUrls.length < 2 ? [] : sectionNames(feedUrls);
    return feedUrls.map((feedUrl, index) => {
        const section = sections[index];
        return { name: section === undefined ? name : `${name}: ${section}`, feedUrl };
    });
}

/**
 * What each of several feeds is of, in their order. Nothing stores it, so it is read from the first part of their paths that
 * is not the same in all: `/tea-and-cake/rss.xml` beside `/boats/rss.xml` is "Tea and Cake". Feeds whose paths do not
 * tell them apart are given by their addresses.
 */
function sectionNames(addresses: readonly string[]): string[] {
    const paths = addresses.map((address) => new URL(address).pathname.split('/').filter((part) => part !== ''));
    const longest = Math.max(...paths.map((path) => path.length));
    const differing = Array.from({ length: longest }, (_unused, index) => paths.map((path) => path[index])).find(
        (parts) => new Set(parts).size > 1,
    );
    return addresses.map((address, index) => {
        const part = differing?.[index];
        return part === undefined ? address.replace(/^https?:\/\//v, '') : titled(part);
    });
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
