import * as valibot from 'valibot';

const MS = valibot.pipe(valibot.number(), valibot.minValue(0));

/**
 * The body of `POST /api/load-time`: when each part of loading the reading view was over, in milliseconds since the
 * browser set out for the page. The images are in none of it, since other sites serve them.
 */
export const LOAD_TIME_BODY = valibot.object({
    /** How the page was come to, as the browser names it: `reload` is the user refreshing it. */
    how: valibot.picklist(['navigate', 'reload', 'back_forward', 'prerender']),
    /** The HTML was here. */
    page: MS,
    /** The stories were asked for. */
    asked: MS,
    /** The stories were all here. */
    answered: MS,
    /** How long the Worker took over them, by its own account; null when the browser does not pass it on. */
    server: valibot.nullable(MS),
    /** The stories were on screen. */
    shown: MS,
});
export type LoadTime = valibot.InferOutput<typeof LOAD_TIME_BODY>;
