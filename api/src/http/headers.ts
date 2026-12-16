/**
 * What every response from this site carries, the app's files included, since every request comes through the Worker.
 * The crawler half asks: the site is its readers' alone and nobody's to index. The security half the browser enforces.
 */
export const SITE_HEADERS = {
    // Reaches what the app's meta tag cannot: JSON, and crawlers that skip the body.
    'x-robots-tag': 'noindex, nosnippet, noarchive, noai, noimageai',
    // No preload: joining the browsers' list is the one step here that cannot be undone on our own timetable. No
    // includeSubDomains either: the rest of the domain is not this project's to speak for.
    'strict-transport-security': 'max-age=31536000',
    'x-content-type-options': 'nosniff',
    // A site the reader goes to, or whose image the app shows, is not told where from; some refuse an image asked
    // for by another site's page. The app's own requests still say, which the check on a write's Origin needs.
    'referrer-policy': 'same-origin',
    // DENY: the app has no iframes, and nothing else has a reason to frame it.
    'x-frame-options': 'DENY',
} as const;
