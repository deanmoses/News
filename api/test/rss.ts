// The feeds that sites answer with in tests. What the parser makes of odd ones is test/unit/feed.test.ts's, which writes
// its own.

/** A story as its feed has it. */
export interface Story {
    title: string;
    link: string;
    /** When it was published: now, unless it says. */
    at?: string;
    guid?: string | undefined;
    /** Whatever else its item holds, as XML. */
    rest?: string;
}

/** A feed of these stories, as XML. */
export function rss(title: string, stories: readonly Story[], about = ''): string {
    const items = stories.map(
        ({ title: headline, link, at = new Date().toUTCString(), guid, rest = '' }) =>
            `<item><title>${headline}</title><link>${link}</link><pubDate>${at}</pubDate>` +
            `${guid === undefined ? '' : `<guid>${guid}</guid>`}${rest}</item>`,
    );
    return (
        `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title>` +
        `<description>${about}</description>${items.join('')}</channel></rss>`
    );
}

/** A site's answer with a feed of these stories. */
export function feedAnswer(title: string, stories: readonly Story[], init: ResponseInit = {}): Response {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/rss+xml');
    return new Response(rss(title, stories), { ...init, headers });
}

/** The answer of the site whose feed `url` is: one story, named for the site and published now. */
export function siteFeed(url: string, status = 200): Response {
    const { host } = new URL(url);
    return feedAnswer(host, [{ title: `From ${host}`, link: `https://${host}/piece` }], { status });
}
