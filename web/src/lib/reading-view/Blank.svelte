<!--
  @component

  What a user sees in place of their news when they follow something and none of it has ever reached them: why, and
  what there is to do about it
-->
<script lang="ts">
    import type { ReadingView } from '@news/shared';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import { DID } from '#lib/wording.ts';

    interface Props {
        why: NonNullable<ReadingView['blank']>;
    }

    let { why }: Props = $props();
</script>

<p>
    {#if why === 'waiting'}
        Your news will arrive after the next daily check, or you can <InlineLink href="/status">check now</InlineLink>.
    {:else if why === 'checking'}
        Your news is on its way.
    {:else if why === 'failed'}
        Something went wrong with the <InlineLink href="/status">last check</InlineLink>.
    {:else if why === 'unread'}
        The people you follow haven't {DID} anything yet. <InlineLink href="/people">Follow more people</InlineLink> or
        <InlineLink href="/sources/add">choose your own news sources</InlineLink>.
    {:else}
        Your sources have nothing recent. <InlineLink href="/assistant">Ask your AI</InlineLink> to suggest more.
    {/if}
</p>

<style>
    p {
        padding: 60px 0;
        font-family: var(--serif);
        text-align: center;
        text-wrap: balance;
    }
</style>
