import type { SharedSource, SourceKind } from '@news/shared';
import { KINDS } from '#lib/kinds.ts';
import { displayName } from '#lib/people.ts';

/** How many of those who follow a source are named before the rest are a number. */
const NAMED = 3;

/** The sources of one kind that were searched for. */
export interface KindSources {
    kind: SourceKind;
    label: string;
    sources: SharedSource[];
}

/**
 * The sources that hold every word of `query`, by kind, in the order they came. A word is looked for in the source's
 * name and description, what its kind is called and the names of those who follow it. No kind is empty.
 */
export function matching(sources: readonly SharedSource[], query: string): KindSources[] {
    const words = query
        .toLowerCase()
        .split(/\s+/v)
        .filter((word) => word !== '');
    return KINDS.map(({ kind, label }) => ({
        kind,
        label,
        sources: sources.filter((source) => {
            const told = [source.name, source.description, label, ...source.followedBy].join('\n').toLowerCase();
            return source.kind === kind && words.every((word) => told.includes(word));
        }),
    })).filter((group) => group.sources.length > 0);
}

/** Who follows a source, the user among them first: "You, Ada, Grace +7". Empty once the last of them has stopped. */
export function followersOf({ following, followedBy }: SharedSource): string {
    const everyone = [...(following ? ['You'] : []), ...followedBy.map((username) => displayName(username))];
    const rest = everyone.length - NAMED;
    return `${everyone.slice(0, NAMED).join(', ')}${rest > 0 ? ` +${String(rest)}` : ''}`;
}

/** What tells one source from another: a magazine and its podcast may share a name. */
export function keyOf({ kind, name }: SharedSource): string {
    return `${kind} ${name}`;
}
