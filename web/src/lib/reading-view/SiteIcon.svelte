<!--
  @component

  The small icon of a site, before the name of a source. It is nothing at all where the site has none, or one that fails to
  load or draws nothing, any of which would leave a gap before the name
-->
<script lang="ts">
    import { isBlank } from './icon.ts';

    interface Props {
        /** The address of the icon, or null for a site with none. */
        icon: string | null;
    }

    let { icon }: Props = $props();
    let broken = $state(false);

    function onload(event: Event): void {
        if (event.currentTarget instanceof HTMLImageElement) {
            broken = isBlank(event.currentTarget);
        }
    }
</script>

{#if icon !== null && !broken}
    <img
        alt=""
        onerror={() => {
            broken = true;
        }}
        {onload}
        src={icon}
    />
{/if}

<style>
    img {
        width: 14px;
        height: 14px;
        margin-right: 6px;
        border-radius: 3px;
        vertical-align: -2px;
    }
</style>
