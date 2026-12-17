import { type Source, type SourceKind, titleOf } from '@news/shared';
import type { Orm } from '../db';
import { Refused } from './changes';
import { feedsKnownTo } from './feeds';
import { standingText } from './sources';

// Finds the source a person means by what they call it, for the tools of an AI. Everything else goes by a source's id.

/** How many names are offered in place of one that no source has. */
const NEAR_NAMES = 10;

/** What a person calls a source, with what tells it from another that goes by the name. */
interface Called {
    /** Its title, or its publication's name. */
    name: string;
    kind?: SourceKind;
    feedUrl?: string | undefined;
}

/**
 * The source a person means by a name, however it is capitalised, as the user has it: the one of that title or, when none
 * has it, of that publication. Refuses a name with none, saying which titles hold it, and one with several, as that of a magazine
 * with sections or a podcast has, saying which they are.
 *
 * @param among - `followed` when it can only be one the user follows, so that it is taken over the others of the name.
 */
export async function sourceNamed(
    database: Orm,
    username: string,
    { name, kind, feedUrl }: Called,
    among: 'all' | 'followed' = 'all',
): Promise<Source> {
    const known = await feedsKnownTo(database, username);
    const sources = kind === undefined ? known : known.filter((source) => source.kind === kind);
    const asked = name.toLowerCase();
    const titled = sources.filter((source) => titleOf(source).toLowerCase() === asked);
    const named = titled.length > 0 ? titled : sources.filter((source) => source.name.toLowerCase() === asked);
    if (named.length === 0) {
        const near = new Set(
            sources.map((source) => titleOf(source)).filter((title) => title.toLowerCase().includes(asked)),
        );
        const hint = near.size === 0 ? '' : `. Did you mean: ${[...near].toSorted().slice(0, NEAR_NAMES).join('; ')}?`;
        throw new Refused(404, `No source is called that${hint}`);
    }
    const followed = among === 'followed' ? named.filter(({ active }) => active) : [];
    const meant = followed.length > 0 ? followed : named;
    const [source, another] = feedUrl === undefined ? meant : meant.filter((each) => each.feedUrl === feedUrl);
    const choices = meant.map((each) => `${titleOf(each)}, ${each.feedUrl} (${standingText(each)})`).join('; ');
    if (source === undefined) {
        throw new Refused(404, `That source has no such feed. It has: ${choices}`);
    }
    if (another !== undefined) {
        throw new Refused(409, `Several sources go by that name. Say which one: ${choices}`);
    }
    return source;
}
