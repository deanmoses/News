import type { ClosedItem } from '@news/shared';

/** One thing the user did: closed the versions of a cluster, or restored them. */
export interface Act {
    /** Its place among all they did, from 1. */
    readonly number: number;
    /** The items it was done to. */
    readonly ids: readonly string[];
    /** What the closed lists show for them now, one in each tab they were in; null when the act restored them. */
    readonly closed: readonly ClosedItem[] | null;
}

/**
 * What the user has done to items since the reading view loaded, in order, which is laid over what the server
 * answered to say what shows now. Where an item is goes by the last thing done to it.
 *
 * Each answer of the server is kept with the number of the last act it was asked for after, and only the acts since
 * then, `asOf` that number, are laid over it. So nothing is cleared when an answer comes, and answers that came at
 * different times can each be right. An act that could not be saved is dropped, which puts the items back wherever
 * they were.
 */
export class Acts {
    /** The number of the latest act, whether or not it was then dropped. */
    latest = 0;
    #kept = $state.raw<readonly Act[]>([]);
    /** Every act kept, by the id of each item it was done to, in order. */
    readonly #byId = $derived(
        Map.groupBy(
            this.#kept.flatMap((act) => act.ids.map((id) => ({ id, act }))),
            ({ id }) => id,
        ),
    );

    /** Records that the user closed the items, as `closed` shows them, or restored them when it is null. */
    add(ids: readonly string[], closed: readonly ClosedItem[] | null): Act {
        this.latest += 1;
        const act: Act = { number: this.latest, ids, closed };
        this.#kept = [...this.#kept, act];
        return act;
    }

    /** Forgets an act that could not be saved. */
    drop(act: Act): void {
        this.#kept = this.#kept.filter((other) => other !== act);
    }

    /** Whether the item has been closed or restored since `asOf`. */
    hasMoved(id: string, asOf: number): boolean {
        return (this.#lastTo(id)?.number ?? 0) > asOf;
    }

    /** Whether the item has been closed since `asOf`, and not restored again. */
    isClosed(id: string, asOf: number): boolean {
        return this.hasMoved(id, asOf) && this.#lastTo(id)?.closed !== null;
    }

    /** The items closed since `asOf` and not restored again, the latest first. */
    closed(asOf: number): ClosedItem[] {
        return this.#kept
            .flatMap(({ closed }) => closed ?? [])
            .filter((item) => this.hasMoved(item.id, asOf) && this.#lastTo(item.id)?.closed?.includes(item) === true)
            .toReversed();
    }

    /** How many times the user has closed something since `asOf`, whether or not it was restored again. */
    closes(asOf: number): number {
        return this.#kept.filter((act) => act.number > asOf && act.closed !== null).length;
    }

    /** The last act done to the item, or undefined when none was. */
    #lastTo(id: string): Act | undefined {
        return this.#byId.get(id)?.at(-1)?.act;
    }
}
