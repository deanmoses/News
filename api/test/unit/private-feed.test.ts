import { describe, expect, it } from 'vitest';
import { privateBecause } from '../../src/settings/private-feed';

describe(privateBecause, () => {
    it.each(['https://ada:hunter2@paper.example/feed', 'https://ada@paper.example/feed'])(
        'finds the login in %s',
        (feedUrl) => {
            expect(privateBecause(feedUrl)).toBe('has a login in it');
        },
    );

    it.each([
        'auth',
        'token',
        'key',
        'KEY',
        'feed_token',
        'private-token',
        'accessToken',
        'api_key',
        'apikey',
        'X-Amz-Signature',
    ])('takes a parameter called %s for a secret, and does not repeat it', (name) => {
        expect(privateBecause(`https://paper.example/feed?page=1&${name}=hunter2`)).toBe(
            `has a secret in it, as "${name}"`,
        );
    });

    it.each([
        { service: 'Substack', feedUrl: 'https://api.substack.com/feed/podcast/1/private/abc.rss' },
        { service: 'Substack', feedUrl: 'https://paper.example/feed/podcast/1/s/2/private/abc.rss' },
        { service: 'Patreon', feedUrl: 'https://www.patreon.com/rss/paper' },
        { service: 'Supercast', feedUrl: 'https://paper.supercast.com/feed/abc.rss' },
        { service: 'Supercast', feedUrl: 'https://feeds.supercast.tech/feeds/abc' },
        { service: 'Supporting Cast', feedUrl: 'https://paper.supportingcast.fm/content/abc.rss' },
        { service: 'Passport', feedUrl: 'https://paper.passport.online/feed/podcast/abc' },
        { service: 'Transistor', feedUrl: 'https://subscribers.transistor.fm/abc' },
        { service: 'Pinecast', feedUrl: 'https://pinecast.com/feed/paper/sub/abc' },
        { service: 'Captivate', feedUrl: 'https://private.captivate.fm/abc' },
        { service: 'RedCircle', feedUrl: 'https://feeds.redcircle.com/1/pf/abc' },
        { service: 'RedCircle', feedUrl: 'https://api.podcache.net/shows/1/pf/abc' },
        { service: 'Castos', feedUrl: 'https://paper.castos.com/feed?uuid=abc' },
        { service: 'Kill the Newsletter', feedUrl: 'https://kill-the-newsletter.com/feeds/abc.xml' },
        { service: 'Google Alerts', feedUrl: 'https://www.google.com/alerts/feeds/1/2' },
        { service: 'Reddit', feedUrl: 'https://www.reddit.com/.rss?feed=abc&user=ada' },
    ])('knows $service by $feedUrl', ({ service, feedUrl }) => {
        expect(privateBecause(feedUrl)).toBe(`is one that ${service} makes for one person`);
    });

    it.each([
        'https://paper.example/feed',
        'https://www.youtube.com/feeds/videos.xml?channel_id=UCabc',
        'https://www.youtube.com/feeds/videos.xml?playlist_id=PLabc',
        'https://paper.example/feed.xml?view=curated-rss',
        'https://paper.example/feed?keyword=tea&author=ada&monkey=1&tokens=3',
        'https://paper.example/feed?key=',
        'https://paper.substack.com/feed',
        'https://api.substack.com/feed/podcast/1.rss',
        'https://paper.passport.online/feed/podcast',
        'https://feeds.transistor.fm/paper',
        'https://feeds.redcircle.com/1',
        'https://pinecast.com/feed/paper',
        'https://paper.castos.com/feed',
        'https://www.reddit.com/r/tea/.rss',
        'https://notpatreon.com/rss/paper',
        // An ordinary podcast's, on a host that names its shows by random ids.
        'https://www.omnycontent.com/d/playlist/00000000-0000-4000-8000-000000000000/podcast.rss',
    ])('finds nothing in %s', (feedUrl) => {
        expect(privateBecause(feedUrl)).toBeNull();
    });
});
