import { API, type FoundSource, type SharedSource, type SourcePriority } from '@news/shared';
import { errorText, ok, send } from '#lib/http.ts';
import { newcomer } from '#lib/newcomer.svelte.ts';
import { keyOf } from '#lib/sources.ts';

/** A change to a source, as the Worker is asked for it. */
export interface Request {
    method: 'POST' | 'PUT' | 'DELETE';
    /** What comes after the address of the sources' operations. */
    path: string;
    body: object;
}

/**
 * What the user has done to the sources on a page since it was opened, laid over what the server answered then. A source
 * so stays where it is in its list, and the change can be seen and undone.
 */
export class SourceChanges {
    /** Whether the user follows each source they have followed or stopped since, by its key. */
    readonly #follows = $state<Record<string, boolean>>({});
    /** The priority of each they have given one since, by its key. */
    readonly #priorities = $state<Record<string, SourcePriority>>({});
    #saving = $state<string | null>(null);
    #refusal = $state<{ key: string; text: string } | null>(null);

    /** Whether the user has followed something since, and follows it still. */
    get hasFollowed(): boolean {
        return Object.values(this.#follows).includes(true);
    }

    /** The source with what the user has done since. */
    asNow(source: SharedSource): SharedSource {
        return {
            ...source,
            following: this.#follows[keyOf(source)] ?? source.following,
            priority: this.#priorities[keyOf(source)] ?? source.priority,
        };
    }

    /** Whether the user has followed or stopped the source since. */
    isTouched(source: SharedSource): boolean {
        return this.#follows[keyOf(source)] !== undefined;
    }

    /** Whether a change to the source is on its way to the server. */
    isSaving(source: SharedSource): boolean {
        return this.#saving === keyOf(source);
    }

    /** Why the last change to the source was not made; null when it was. */
    refusalOf(source: SharedSource): string | null {
        return this.#refusal?.key === keyOf(source) ? this.#refusal.text : null;
    }

    /** The user follows the source now, or has stopped. */
    followed(source: SharedSource, wanted: boolean): void {
        this.#follows[keyOf(source)] = wanted;
        if (wanted) {
            newcomer.follow();
        }
    }

    /** Follows a source or stops. */
    async follow(source: SharedSource, wanted: boolean): Promise<void> {
        const { name, section, kind } = source;
        await this.#setFollows(source, wanted, [
            { method: wanted ? 'PUT' : 'DELETE', path: '/following', body: { name, section, kind } },
        ]);
    }

    /**
     * Follows or stops one that was found and may be new here.
     *
     * @param first - What follows it the first time, one request or more.
     */
    async followFound(source: SharedSource, wanted: boolean, first: readonly Request[]): Promise<void> {
        await (wanted && !this.isTouched(source) ? this.#setFollows(source, true, first) : this.follow(source, wanted));
    }

    async prioritize(source: SharedSource, priority: SourcePriority): Promise<void> {
        const { name, section, kind } = source;
        const body = { name, section, kind, priority };
        await this.#change(source, [{ method: 'PUT', path: '/priority', body }], () => {
            this.#priorities[keyOf(source)] = priority;
        });
    }

    async #setFollows(source: SharedSource, wanted: boolean, requests: readonly Request[]): Promise<void> {
        await this.#change(source, requests, () => {
            this.followed(source, wanted);
        });
    }

    /** Sends a change to a source, and has `done` show it once it is made. */
    async #change(source: SharedSource, requests: readonly Request[], done: () => void): Promise<void> {
        const key = keyOf(source);
        this.#saving = key;
        this.#refusal = null;
        try {
            for (const { method, path, body } of requests) {
                await ok(await send(method, `${API.settingsSources}${path}`, body));
            }
            done();
        } catch (error) {
            this.#refusal = { key, text: errorText(error) };
        }
        this.#saving = null;
    }
}

/** What follows a feed that was found, the first time: it is added, or turned on again when the user had stopped it. */
export function firstly({ add, stoppedId }: Pick<FoundSource, 'add' | 'stoppedId'>): Request {
    return stoppedId === null
        ? { method: 'POST', path: '', body: add }
        : { method: 'DELETE', path: `/${String(stoppedId)}/inactive`, body: {} };
}
