/** Calls `then` once the browser has put on screen what is drawn now: the frame after next begins when it has. */
export function afterPaint(then: () => void): void {
    requestAnimationFrame(() => {
        requestAnimationFrame(then);
    });
}
