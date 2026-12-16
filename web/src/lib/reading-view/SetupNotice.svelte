<!--
  @component

  Asks a reader who has sources but has said nothing of what they like to do so, set off from the items so that it is
  not passed over
-->
<script lang="ts">
    import InlineLink from '#lib/ui/InlineLink.svelte';
</script>

<aside aria-label="Setup">
    <span aria-hidden="true">👉</span>
    <p>
        Finish setting up: <InlineLink href="/assistant">tell your AI</InlineLink> what you like.
    </p>
</aside>

<style>
    aside {
        display: flex;
        gap: 14px;
        align-items: center;
        padding: 14px 18px;
        border: 1px solid var(--line);
        border-radius: var(--radius-l);
        background: var(--card);
    }

    span {
        font-size: var(--fs-display);
        line-height: 1;
    }
</style>
