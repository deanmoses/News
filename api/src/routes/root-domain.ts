// The domain above the site's, which is here for its icon and sends a visitor on to the site. Claude shows a custom
// connector with the icon Google has for the last two labels of its address, deanmoses.com, whatever the site or the MCP
// server says its own is.

/** The second hostname in api/wrangler.jsonc. Nothing of the app's is answered there. */
export const ROOT_DOMAIN = 'deanmoses.com';

/** The M on newsprint, which has no transparency: Claude puts a transparent icon on white. */
const ICON = '/apple-touch-icon.png';

/**
 * Sends a browser on to the site. A page does it, not an HTTP redirect, so that Google finds the icon at this address:
 * a redirect would leave it to look at the site, for which it had no icon to give.
 */
const page = (site: string): string => `<!doctype html>
<html lang="en">
    <head>
        <meta charset="utf-8" />
        <title>Mo News</title>
        <meta http-equiv="refresh" content="0; url=${site}/" />
        <link rel="icon" href="${ICON}" type="image/png" sizes="180x180" />
        <link rel="apple-touch-icon" href="${ICON}" />
    </head>
    <body><a href="${site}/">Mo News</a></body>
</html>
`;

/** Answers any request to the root domain: the page, its icon, and nothing else. */
export async function rootDomain(request: Request, env: Env): Promise<Response> {
    switch (new URL(request.url).pathname) {
        case '/':
            return new Response(page(env.SITE_ORIGIN), { headers: { 'content-type': 'text/html; charset=utf-8' } });
        case ICON:
        case '/favicon.ico': {
            const icon = await env.ASSETS.fetch(new URL(ICON, request.url));
            return new Response(icon.body, icon);
        }
        default:
            return new Response('Not Found', { status: 404 });
    }
}
