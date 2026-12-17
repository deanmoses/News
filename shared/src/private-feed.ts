// Tells a feed that is one person's, as a paid newsletter's or podcast's often is, by its address. Every user is shown
// the address of every feed, and whoever has such an address can read what its owner pays for.
//
// It cannot catch them all: some secret addresses look ordinary, and an ordinary one can be long and random, so length is
// no sign. Nor is a feed's `itunes:block`, which Substack puts in all of its feeds.

/** The words that end the name of a parameter holding a secret: `auth`, `feed_token`, `X-Amz-Signature`. */
const SECRET_WORDS = new Set([
    'apikey',
    'auth',
    'authkey',
    'authtoken',
    'accesstoken',
    'credential',
    'credentials',
    'feedkey',
    'feedtoken',
    'jwt',
    'key',
    'pass',
    'passwd',
    'password',
    'pwd',
    'secret',
    'sig',
    'signature',
    'token',
]);

/** A service's addresses for one subscriber. */
interface PrivateFormat {
    service: string;
    /** The site, its subdomains included. Left out for a path that is the service's wherever it is, as on a custom domain. */
    host?: string;
    path: RegExp;
    /** A parameter the address also has to have, for a service whose path alone does not tell. */
    parameter?: string;
}

/**
 * The formats known, most of them from the table PodNotes keeps at https://podnotes.obsidian.guide/private-feeds/. A
 * service whose secret is in a parameter named as one, as Memberful's and GitHub's are, needs no entry.
 */
const PRIVATE_FORMATS: PrivateFormat[] = [
    { service: 'Substack', path: /^\/feed\/podcast\/.+\/private\/./v },
    { service: 'Patreon', host: 'patreon.com', path: /^\/rss\/./v },
    { service: 'Supercast', host: 'supercast.com', path: /^\/feeds?\/./v },
    { service: 'Supercast', host: 'supercast.tech', path: /^\/feeds?\/./v },
    { service: 'Supporting Cast', host: 'supportingcast.fm', path: /^\/content\/./v },
    // Without the last part it is the public feed.
    { service: 'Passport', host: 'passport.online', path: /^\/feed\/[^\/]+\/./v },
    { service: 'Transistor', host: 'subscribers.transistor.fm', path: /^\/./v },
    { service: 'Pinecast', host: 'pinecast.com', path: /^\/feed\/[^\/]+\/sub\/./v },
    { service: 'Captivate', host: 'private.captivate.fm', path: /^\/./v },
    { service: 'RedCircle', host: 'feeds.redcircle.com', path: /^\/[^\/]+\/pf\/./v },
    { service: 'RedCircle', host: 'api.podcache.net', path: /^\/shows\/[^\/]+\/pf\/./v },
    { service: 'Castos', host: 'castos.com', path: /^\//v, parameter: 'uuid' },
    // These two are a person's own rather than paid for: their inbox, and what they have Google watch for.
    { service: 'Kill the Newsletter', host: 'kill-the-newsletter.com', path: /^\/feeds\/./v },
    { service: 'Google Alerts', host: 'google.com', path: /^\/alerts\/feeds\/./v },
    { service: 'Reddit', host: 'reddit.com', path: /^\//v, parameter: 'feed' },
];

/** Whether a parameter's name says that it holds a secret. `channel_id`, `keyword` and `author` do not. */
function namesSecret(name: string): boolean {
    const words = name
        .replaceAll(/(?<=[a-z])(?=[A-Z])/gv, '-')
        .toLowerCase()
        .split(/[^a-z]+/v)
        .filter((word) => word !== '');
    return SECRET_WORDS.has(words.at(-1) ?? '');
}

/**
 * What in the address says that the feed is private, to follow "The address"; null when nothing does. It never repeats
 * the secret.
 */
export function privateBecause(feedUrl: string): string | null {
    const { username, password, hostname, pathname, searchParams } = new URL(feedUrl);
    if (username !== '' || password !== '') {
        return 'has a login in it';
    }
    const given = [...searchParams].filter(([, value]) => value !== '').map(([name]) => name);
    const secret = given.find((name) => namesSecret(name));
    if (secret !== undefined) {
        return `has a secret in it, as "${secret}"`;
    }
    const format = PRIVATE_FORMATS.find(
        ({ host, path, parameter }) =>
            (host === undefined || hostname === host || hostname.endsWith(`.${host}`)) &&
            path.test(pathname) &&
            (parameter === undefined || given.includes(parameter)),
    );
    return format === undefined ? null : `is one that ${format.service} makes for one person`;
}

/** Sites whose public feeds have long random ids in their addresses. */
const RANDOM_IDS = ['youtube.com', 'omnycontent.com', 'redcircle.com'];

/**
 * Whether a part of the address is long and random, as a secret is. Most such are only how a podcast's host names its
 * shows, so it is no reason to refuse a feed, but it is one to have the user look before they follow many at once.
 */
export function mayBePrivate(feedUrl: string): boolean {
    const { hostname, pathname, searchParams } = new URL(feedUrl);
    if (
        RANDOM_IDS.some((host) => hostname === host || hostname.endsWith(`.${host}`)) ||
        pathname.includes('/public/')
    ) {
        return false;
    }
    const parts = [...pathname.split(/[\/.]/v), ...searchParams.values()];
    return parts.some(
        (part) =>
            /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iv.test(part) ||
            (/^\w{20,}$/v.test(part) && /[a-z]/iv.test(part) && (part.match(/\d/gv)?.length ?? 0) >= 3),
    );
}
