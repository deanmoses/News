import { API } from '@news/shared';
import { eq, isNotNull } from 'drizzle-orm';
import { type Orm, schema } from '../db';

// The sites' icons, which the pipeline fetched (`api/src/pipeline/images.ts`), as the app is given them.

/** Answers where the icon of the site that a link is on is served, or null when the site has none. */
export async function siteIcons(database: Orm): Promise<(link: string) => string | null> {
    const { siteIcon } = schema;
    const rows = await database.select({ host: siteIcon.host }).from(siteIcon).where(isNotNull(siteIcon.dataUrl)).all();
    const withIcon = new Set(rows.map(({ host }) => host));
    return (link) => {
        const host = URL.parse(link)?.host;
        return host !== undefined && withIcon.has(host) ? `${API.icon}/${host}` : null;
    };
}

/** A site's icon as the image it is, or null when the site has none. */
export async function readIcon(database: Orm, host: string): Promise<{ type: string; bytes: Uint8Array } | null> {
    const row = await database
        .select({ dataUrl: schema.siteIcon.dataUrl })
        .from(schema.siteIcon)
        .where(eq(schema.siteIcon.host, host))
        .get();
    const match = /^data:(?<type>image\/[^,;]+);base64,(?<data>.+)$/v.exec(row?.dataUrl ?? '');
    const { type, data } = match?.groups ?? {};
    return type === undefined || data === undefined ? null : { type, bytes: Uint8Array.fromBase64(data) };
}
