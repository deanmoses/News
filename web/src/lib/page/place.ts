import { SOURCE_KIND, type SourceKind } from '@news/shared';

/**
 * Where on the page the reader is, which the address holds so that the browser's Back leaves the search and a reload
 * comes back to the same place: `/?tab=watch` is the videos, and `/?q=tea` the search for tea.
 */
export interface Place {
    /** The tab showing, or the one to go back to from the search. */
    tab: SourceKind;
    /** What the search box holds; null when the search is not showing. */
    query: string | null;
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
    };
}

/** The address of a place, as short as it can be: the articles are `/`. */
export function hrefOf({ tab, query }: Place): string {
    const params = new URLSearchParams();
    if (tab !== 'read') {
        params.set('tab', tab);
    }
    if (query !== null) {
        params.set('q', query);
    }
    return params.size === 0 ? '/' : `/?${params.toString()}`;
}
