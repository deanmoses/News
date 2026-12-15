/**
 * Whether each icon seen so far is blank, by its address, so that an icon is looked at once however many items show it.
 */
const seen = new Map<string, boolean>();

/**
 * Whether a loaded icon draws nothing: some sites answer with an icon whose every pixel is transparent, which would
 * leave a gap where it stands. An icon with no size of its own, as a vector one can be, counts as drawing something.
 */
export function isBlank(image: HTMLImageElement): boolean {
    const known = seen.get(image.src);
    if (known !== undefined) {
        return known;
    }
    const blank = drawsNothing(image);
    seen.set(image.src, blank);
    return blank;
}

function drawsNothing(image: HTMLImageElement): boolean {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (context === null || canvas.width === 0 || canvas.height === 0) {
        return false;
    }
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    // Every fourth byte is a pixel's opacity.
    for (let index = 3; index < data.length; index += 4) {
        if (data[index] !== 0) {
            return false;
        }
    }
    return true;
}
