<!--
  @component

  What the site is and what it goes by, for anyone: it needs no login, so that it can be sent to someone before they are
  invited. Its words are Moses's, and are also in CLAUDE.md and README.md
-->
<script lang="ts">
    import Nameplate from '#lib/auth/Nameplate.svelte';
    import Meta from '#lib/ui/Meta.svelte';

    const PRINCIPLES = [
        { name: 'Rank by interest not date', text: 'Oldies but goodies beat newer but less good.' },
        {
            name: 'No gamification',
            text: 'No counts, streaks, rewards, progress indicators. No “Save for Later” that gives you yet another inbox of tasks.',
        },
        {
            name: 'Take you at your word',
            text: 'You say what you want, in plain English. Doesn’t infer preferences from your clicks, which often gets you snack food you didn’t want.',
        },
        {
            name: 'Prioritize getting rid of the unwanted',
            text: 'If you say you don’t like a type of content, it’s left out. Promos, op-eds, political news, whatever you don’t want. It might get rid of too much, but that’s better than not taking enough away. Your attention is too valuable to be spent on triggering crap.',
        },
        {
            name: 'Ethical content consumption',
            text: 'You do your reading on the actual publisher’s site, where they can monetize your eyeball.',
        },
    ];
</script>

<svelte:head><title>About Mo News</title></svelte:head>

<main>
    <a class="name" href="/" title="Home"><Nameplate /></a>
    <p>
        This is a <strong>slow newsreader</strong>. Traditional feed readers show everything, newest first. News apps
        attempt to keep you clicking regardless of whether it’s healthy. This one’s different: it tries to give you only
        what you will most want to read, regardless of how new it is, and then stops.
    </p>
    <ul>
        {#each PRINCIPLES as { name, text } (name)}
            <li>
                <h2>{name}</h2>
                <p>{text}</p>
            </li>
        {/each}
    </ul>
    <p class="invitation"><Meta>By invitation only</Meta></p>
</main>

<style>
    main {
        display: grid;
        gap: 28px;
        max-width: 640px;
        margin: 0 auto;
        padding: 64px 24px 80px;
        font-family: var(--serif);
    }

    .name {
        justify-self: center;
        margin-bottom: 12px;
    }

    ul {
        display: grid;
        gap: 24px;
    }

    /* Set apart by more than weight, as the serif's bold is close to its regular. */
    h2 {
        margin: 0 0 4px;
        font-size: var(--fs-title);
        font-weight: 700;
        line-height: 1.3;
    }

    li p {
        color: var(--mut);
    }

    .invitation {
        text-align: center;
    }
</style>
