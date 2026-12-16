/**
 * A user on their way from the welcome to their first news. The welcome sends them to pages that otherwise stand alone,
 * which show the way on once there is something to read. It is forgotten when the app is loaded afresh.
 */
class Newcomer {
    #isWelcomed = $state(false);
    #hasFollowed = $state(false);

    /** Whether they came from the welcome and have followed something since. */
    get canStart(): boolean {
        return this.#isWelcomed && this.#hasFollowed;
    }

    /** The welcome is showing. */
    welcome(): void {
        this.#isWelcomed = true;
        this.#hasFollowed = false;
    }

    /** They followed someone or a source. */
    follow(): void {
        this.#hasFollowed = true;
    }

    /** They have gone on to the reading view, and it is no longer the welcome. */
    arrive(): void {
        this.#isWelcomed = false;
    }
}

export const newcomer = new Newcomer();
