import * as valibot from 'valibot';

/** What `GET /api/health` answers when the Worker is up. */
export const HEALTH = valibot.object({ ok: valibot.literal(true) });
export type Health = valibot.InferOutput<typeof HEALTH>;
