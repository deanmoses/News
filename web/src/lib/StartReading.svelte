<!--
  @component

  The way on to the reading view for a user who came here from the welcome and has followed something: a button at the foot of
  the window, so that it is in sight however far down a list they are. Nobody else is shown it
-->
<script lang="ts">
    import { newcomer } from '#lib/newcomer.svelte.ts';
    import Button from '#lib/ui/Button.svelte';
</script>

{#if newcomer.canStart}
    <div><Button href="/" look="start">Start reading</Button></div>
{/if}

<style>
    div {
        position: fixed;
        bottom: calc(24px + env(safe-area-inset-bottom));
        left: 50%;
        transform: translateX(-50%);
    }
</style>
