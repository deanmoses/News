// Draws the app's icons from web/static/icon.svg, the one source: apple-touch-icon.png, which an iPhone or iPad puts on
// its home screen, and favicon.ico, which a browser asks for on its own. Browsers that read SVG use icon.svg itself.
// Run it after changing icon.svg, and commit what it writes.
//
// The M in icon.svg is the letter from UnifrakturMaguntia (SIL Open Font License), turned into a path so that no
// device needs the font. To change the letter, outline it again from the font; the font is not in the repo.
//
// Usage: npm run icons

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const STATIC = path.resolve(import.meta.dirname, '..', 'web', 'static');

/** The SVG drawn as a square PNG of this many pixels a side. */
function png(svg: string, size: number): Buffer {
    return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
}

/** An .ico holding each PNG as it is, which every current browser reads. */
function ico(images: readonly { size: number; data: Buffer }[]): Buffer {
    const header = Buffer.alloc(6);
    header.writeUInt16LE(1, 2); // an icon, not a cursor
    header.writeUInt16LE(images.length, 4);
    const entries: Buffer[] = [];
    let offset = header.length + 16 * images.length;
    for (const { size, data } of images) {
        const entry = Buffer.alloc(16);
        entry.writeUInt8(size % 256, 0); // 0 means 256
        entry.writeUInt8(size % 256, 1);
        entry.writeUInt16LE(1, 4); // colour planes
        entry.writeUInt16LE(32, 6); // bits a pixel
        entry.writeUInt32LE(data.length, 8);
        entry.writeUInt32LE(offset, 12);
        entries.push(entry);
        offset += data.length;
    }
    return Buffer.concat([header, ...entries, ...images.map(({ data }) => data)]);
}

const svg = await readFile(path.join(STATIC, 'icon.svg'), 'utf8');
// iOS rounds the corners itself, so the touch icon is a full square.
await writeFile(path.join(STATIC, 'apple-touch-icon.png'), png(svg, 180));
await writeFile(path.join(STATIC, 'favicon.ico'), ico([16, 32].map((size) => ({ size, data: png(svg, size) }))));
