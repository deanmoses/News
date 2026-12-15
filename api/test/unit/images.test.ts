import { describe, expect, it } from 'vitest';
import { iconLinks, pageImage } from '../../src/pipeline/images';
import { chunks, pooled } from '../../src/pipeline/pool';

const READING_VIEW = 'https://paper.example/stories/a';

describe(pageImage, () => {
    it('reads og:image, with its entities decoded', () => {
        const html = '<head><meta property="og:image" content="https://cdn.example/a.jpg?w=1&amp;h=2"></head>';

        expect(pageImage(html, READING_VIEW)).toBe('https://cdn.example/a.jpg?w=1&h=2');
    });

    it('reads twitter:image, whichever order the attributes come in', () => {
        const html = `<meta content='/images/a.png' name='twitter:image' />`;

        expect(pageImage(html, READING_VIEW)).toBe('https://paper.example/images/a.png');
    });

    it('takes the first of the two that names a web address', () => {
        const html =
            '<meta property="og:image" content=""><meta property="og:image" content="data:image/png;base64,AA">' +
            '<meta name="twitter:image" content="https://cdn.example/b.jpg">' +
            '<meta property="og:image" content="https://cdn.example/c.jpg">';

        expect(pageImage(html, READING_VIEW)).toBe('https://cdn.example/b.jpg');
    });

    it('answers null for a page that names none', () => {
        expect(pageImage('<meta property="og:title" content="https://cdn.example/a.jpg">', READING_VIEW)).toBeNull();
    });
});

describe(iconLinks, () => {
    it('lists the icons a page links, in order, against the page', () => {
        const html =
            '<link rel="stylesheet" href="/site.css"><link rel="shortcut icon" href="/favicon.png">' +
            '<link href="https://cdn.example/touch.png" rel="apple-touch-icon">';

        expect(iconLinks(html, 'https://paper.example/')).toStrictEqual([
            'https://paper.example/favicon.png',
            'https://cdn.example/touch.png',
        ]);
    });
});

describe(pooled, () => {
    it('answers in the order asked, with no more than the limit at once', async () => {
        let running = 0;
        let most = 0;

        const results = await pooled([30, 10, 20, 5], 2, async (wait) => {
            most = Math.max(most, ++running);
            await new Promise<void>((resolve) => {
                setTimeout(resolve, wait);
            });
            running--;
            return wait * 2;
        });

        expect(results).toStrictEqual([60, 20, 40, 10]);
        expect(most).toBe(2);
    });
});

describe(chunks, () => {
    it('cuts a list into runs', () => {
        expect(chunks([1, 2, 3, 4, 5], 2)).toStrictEqual([[1, 2], [3, 4], [5]]);
        expect(chunks([], 2)).toStrictEqual([]);
    });
});
