import * as valibot from 'valibot';

/**
 * Another user, as the one asking may know them. Who else they follow, or who else follows them, is never said.
 */
export const PERSON = valibot.object({
    username: valibot.string(),
    /** Whether the one asking follows them. */
    following: valibot.boolean(),
    /** Whether they follow the one asking. */
    followsYou: valibot.boolean(),
});
export type Person = valibot.InferOutput<typeof PERSON>;

/** What `GET /api/people` answers: every other user, by name. */
export const PEOPLE = valibot.object({ people: valibot.array(PERSON) });
export type People = valibot.InferOutput<typeof PEOPLE>;
