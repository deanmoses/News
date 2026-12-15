import { AUTHORIZE_PATH } from '@news/shared';

/**
 * Where the login page at `url` sends the reader once they are logged in, when the page that connects an app sent them
 * there, or null. Only that page is gone to: anyone can write a link to the login page with any address in it.
 */
export function approvalAfterLogin(url: { searchParams: Pick<URLSearchParams, 'get'> }): string | null {
    const next = url.searchParams.get('next');
    return next?.startsWith(`${AUTHORIZE_PATH}?`) === true ? next : null;
}
