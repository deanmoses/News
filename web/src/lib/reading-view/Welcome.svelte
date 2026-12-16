<!--
  @component

  What a user who follows nothing sees in place of the news: a welcome by name, and the ways to get some, the easiest first
-->
<script lang="ts">
    import { onMount } from 'svelte';
    import { currentUser } from '#lib/auth/passkeys.ts';
    import { newcomer } from '#lib/newcomer.svelte.ts';
    import { displayName } from '#lib/people.ts';
    import InlineLink from '#lib/ui/InlineLink.svelte';

    /**
     * The W of UnifrakturMaguntia (SIL Open Font License), the font of the M in `web/static/icon.svg`, as a path so that
     * no device needs the font. It stands on the line at 100.
     */
    const W =
        'M68.8 66.3Q75.4 66.6 79.7 62.8Q80.6 62 81.2 62.5Q81.9 63 81.2 63.7Q75.8 69 69.8 68.8Q62.2 68.7 57.3 63.6Q52.5 58.6 52.4 50.4Q52 42 58.9 35.6Q65.9 29.3 75.9 29.3Q87.1 29.3 94 36.7Q94.7 37.4 95.3 36.6Q100 29.1 103.1 29Q106.3 28.9 111.4 36Q112 36.7 112.6 36.1Q113.6 35.2 114.2 34.7Q121.2 28.2 130.9 29.1Q140.6 30 145 38.6Q146.3 41.4 147 43.9Q147.8 46.4 150.2 47.9Q151.6 48.6 151.6 49.3Q151.6 50 150.7 50.2Q147.4 50.9 144.3 53Q141 56.5 142.2 59.6Q143.4 62.7 148.6 66.4Q155.2 71.2 154.5 78.1Q153.8 85.1 146.4 92.1Q137.2 101.1 129.1 101.1Q121 101.2 114.6 94.4Q111.4 91.1 107.5 93.7Q97 102 90 100.6Q83.1 99.2 78.4 92.8Q70.9 82.4 62.3 87.7Q61.2 88.5 60.6 87.9Q60.1 87.2 60.9 86.5Q67.7 80.5 72.6 79.1Q77.5 77.6 81.3 79Q81.9 79.2 82.2 78.8Q86 74.5 88.3 69.1Q90.5 63.7 90.2 57.7Q89.9 51.4 84.6 44.8Q79.3 38.3 70.5 39.1Q65.2 39.6 60.8 43.1Q56.4 46.6 56.1 52.3Q56.1 58 59.4 62Q62.8 66 68.8 66.3ZM139.6 53.1Q136.5 50.8 135 47.9Q133.4 44.9 132 41.9Q128.9 35.7 124 34Q119.1 32.3 115.9 35.8Q112.6 39.4 112.7 43.9Q112.8 48.5 117.7 55.1Q123.1 62.7 123.6 68.9Q124.2 75 119.6 81.5Q119.3 81.9 119.4 82.3Q119.5 82.6 120.1 82.7Q122.2 83.3 125 85.7Q132.6 93.9 137.3 94.3Q142 94.6 144.8 91.1Q146.8 88.5 146.4 85Q146 81.5 138.1 75.1Q127.2 66.6 135.1 58.5Q137.5 56.2 139.7 54.4Q140 54.1 140 53.7Q140 53.4 139.6 53.1ZM96.4 39.8Q101.2 47.5 99.3 57.6Q98.1 63.6 93.5 69.2Q88.9 74.9 84.1 79.2Q83.4 79.9 84.2 80.5Q86.4 82 89.4 85.2Q94.2 90.8 98.9 92.5Q103.5 94.3 109.8 88.9Q115.8 83.7 114.3 77.5Q112.8 71.3 108.3 64.8Q103.3 57.6 104.2 51.2Q105.1 44.8 109.9 39.1Q110.3 38.6 109.9 38Q106.1 33.9 103 34Q100 34.2 96.4 38.9Q96.1 39.4 96.4 39.8Z';

    const username = whoIsHere();

    onMount(() => {
        newcomer.welcome();
    });

    /** The user's name, or null when it could not be had: the welcome does without it. */
    async function whoIsHere(): Promise<string | null> {
        try {
            const user = await currentUser();
            return user === null ? null : displayName(user);
        } catch {
            return null;
        }
    }
</script>

<!-- Nothing shows until the name is known, so that the welcome does not change once it is read. -->
{#await username then name}
    <div>
        <h1 aria-label={name === null ? 'Welcome!' : `Welcome, ${name}!`}>
            <svg aria-hidden="true" viewBox="52 28 103 72"><path d={W} /></svg><span aria-hidden="true">
                {name === null ? 'elcome!' : `elcome, ${name}!`}
            </span>
        </h1>
        <p class="ways">
            <InlineLink href="/people">Follow someone</InlineLink> to read what they're reading, or <InlineLink
                href="/sources/not-following"
            >
                choose your own news sources
            </InlineLink>, or <InlineLink href="/assistant">connect an AI</InlineLink> to help you choose.
        </p>
        <p class="about"><InlineLink href="/about">What is Mo News?</InlineLink></p>
    </div>
{/await}

<style>
    div {
        display: flex;
        flex-direction: column;
        gap: 16px;

        /* Fills the window under the header (110px, with the space around it), and most of the space the reading view leaves at its foot. */
        min-height: calc(100dvh - 142px);
        margin-bottom: -48px;
        padding-top: 60px;
        font-family: var(--serif);
        text-align: center;
    }

    h1 {
        margin: 0;
        font-size: var(--fs-display);
        font-weight: 500;
    }

    .ways {
        text-wrap: balance;
    }

    /* At the bottom of the window, or under the rest in one too short for that. */
    .about {
        margin-top: auto;
    }

    /* An initial taller than the line, standing on it, in the colours of the M above. */
    svg {
        width: 2.15em;
        height: 1.5em;
        margin-right: 0.04em;
        overflow: visible;
        vertical-align: baseline;
        fill: light-dark(var(--navy), var(--cream));
    }
</style>
