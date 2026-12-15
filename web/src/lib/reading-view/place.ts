import { SOURCE_KIND, type SourceKind } from '@news/shared';

/**
 * Where in the reading view the reader is, which the address holds so that the browser's Back leaves the search and a
 * reload comes back to the same place: `/?tab=watch` is the videos, and `/?q=tea` the search for tea. `/?trial=3` is
 * the reading view as it would be under the trial with that id, which every place in it keeps.
 */
export interface Place {
    /** The tab showing, or the one to go back to from the search. */
    tab: SourceKind;
    /** What the search box holds; null when the search is not showing. */
    query: string | null;
    /** The trial of the preferences the reading view is shown under, by its id; null for the reading view as it is. */
    trial: number | null;
}

/** The part of an address this reads: a `URL` has it, as does the one SvelteKit gives a page. */
interface Address {
    searchParams: Pick<URLSearchParams, 'get'>;
}

/** The place an address names. A tab it does not know is the articles. */
export function placeOf(url: Address): Place {
    const named = url.searchParams.get('tab');
    return {
        tab: SOURCE_KIND.options.find((kind) => kind === named) ?? 'read',
        query: url.searchParams.get('q'),
        trial: trialOf(url),
    };
}

/** The trial an address names, by its id; null when it names none. */
export function trialOf(url: Address): number | null {
    const named = url.searchParams.get('trial') ?? '';
    return /^[1-9]\d{0,14}$/v.test(named) ? Number(named) : null;
}

/** The address of a place, as short as it can be: the articles are `/`. */
export function hrefOf({ tab, query, trial }: Place): string {
    const params = new URLSearchParams();
    if (tab !== 'read') {
        params.set('tab', tab);
    }
    if (query !== null) {
        params.set('q', query);
    }
    if (trial !== null) {
        params.set('trial', String(trial));
    }
    return params.size === 0 ? '/' : `/?${params.toString()}`;
}
