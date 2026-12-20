import type { SourceKind } from '@news/shared';
import { KINDS } from '#lib/kinds.ts';

// The addresses in the reading view: `/` is the articles, `/videos` and `/podcasts` the other tabs, and `/search?q=tea`
// the search for tea. Each can also name a trial of the preferences, as `/videos?trial=3`, to show the reading view as
// it would be under it, and a link from one place to another keeps the trial.

/** The part of an address this reads: a `URL` has it, as does the one SvelteKit gives a page. */
interface Address {
    searchParams: Pick<URLSearchParams, 'get'>;
}

/** The trial an address names, by its id; null when it names none. */
export function trialOf(url: Address): number | null {
    const named = url.searchParams.get('trial') ?? '';
    return /^[1-9]\d{0,14}$/v.test(named) ? Number(named) : null;
}

/** The address of a tab, under a trial when `trial` is not null. */
export function tabHref(tab: SourceKind, trial: number | null = null): string {
    return hrefOf(KINDS.find(({ kind }) => kind === tab)?.path ?? '/', trial === null ? {} : { trial: String(trial) });
}

/** The address of the search for `query`, or of the search with nothing in its box when that is empty. */
export function searchHref(query: string, trial: number | null = null): string {
    return hrefOf('/search', {
        ...(query === '' ? {} : { q: query }),
        ...(trial === null ? {} : { trial: String(trial) }),
    });
}

/** The tab that shows at the address of `named`: that one while it has something in it, or else the first there is. */
export function tabShown(tabs: readonly SourceKind[], named: SourceKind = 'read'): SourceKind {
    return tabs.includes(named) ? named : (tabs[0] ?? 'read');
}

function hrefOf(path: string, query: Record<string, string>): string {
    const params = new URLSearchParams(query);
    return params.size === 0 ? path : `${path}?${params.toString()}`;
}

/** The address of a trial's own page: how it is going, and then what it would change. */
export function trialHref(trial: number): string {
    return `/trial/${String(trial)}`;
}
