import { ALL_SOURCES, API, type SharedSource, type SourceKind, type SourcePriority, titleOf } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import { KINDS } from '#lib/kinds.ts';
import { displayName } from '#lib/people.ts';
import type { IconName } from '#lib/ui/icons.ts';

/** Some sources of one kind, under a heading when they have one of their own. */
interface Group {
    label: string | null;
    icon?: IconName | undefined;
    sources: SharedSource[];
}

/** The sources of one kind, in their groups. */
export interface KindGroups {
    kind: SourceKind;
    label: string;
    groups: Group[];
}

/** The icons of what a source can be to the user beyond one they follow. */
export const PRIORITY_ICONS = { favorite: 'star', 'always shown': 'eye' } as const satisfies Partial<
    Record<SourcePriority, IconName>
>;

const PRIORITIES: readonly { priority: SourcePriority; label: string; icon?: IconName }[] = [
    { priority: 'always shown', label: 'Always shown', icon: PRIORITY_ICONS['always shown'] },
    { priority: 'favorite', label: 'Favorites', icon: PRIORITY_ICONS.favorite },
    { priority: 'normal', label: 'Others' },
];

/** How many of those who follow a source are named before the rest are a number. */
const NAMED = 3;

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
            const groups = PRIORITIES.map(({ priority, label, icon }) => ({
                label,
                icon,
                sources: its
                    .filter((source) => source.priority === priority)
                    .toSorted((one, other) => byTitle(one, other)),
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
    return byKind(sources.toSorted((one, other) => byTitle(one, other)));
}

/**
 * The sources that hold every word of `query`, by kind, in the order they came. A word is looked for in
 * the source's title and description, what its kind is called and the names of those who follow it. No kind is empty.
 */
export function matching(sources: readonly SharedSource[], query: string): KindGroups[] {
    const words = query
        .toLowerCase()
        .split(/\s+/v)
        .filter((word) => word !== '');
    return byKind(
        sources.filter((source) => {
            const kind = KINDS.find((each) => each.kind === source.kind)?.label;
            const told = [titleOf(source), source.description, kind, ...source.followedBy].join('\n').toLowerCase();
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

/** Alphabetical order, in which "The Canal" is under C. */
function byTitle(one: SharedSource, other: SharedSource): number {
    return filedAs(titleOf(one)).localeCompare(filedAs(titleOf(other)), 'en');
}

function filedAs(title: string): string {
    return title.replace(/^the\s+/iv, '');
}
