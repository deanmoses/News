<!--
  @component

  The line over a headline: the source, with its icon where it has one, and the date
-->
<script lang="ts">
    import type { Day } from '@news/shared';
    import { displayDate } from '#lib/dates.ts';
    import Meta from '#lib/ui/Meta.svelte';
    import { isBlank } from './icon.ts';

    interface Props {
        source: string;
        /** The address of the source's icon, or null for one with none. */
        icon: string | null;
        publishedOn: Day;
    }

    let { source, icon, publishedOn }: Props = $props();
    /** Whether the icon failed to load or draws nothing, either of which would leave a gap before the name. */
    let broken = $state(false);

    function onload(event: Event): void {
        if (event.currentTarget instanceof HTMLImageElement) {
            broken = isBlank(event.currentTarget);
        }
    }
</script>

<Meta block>
    {#if icon !== null && !broken}
        <img
            alt=""
            onerror={() => {
                broken = true;
            }}
            {onload}
            src={icon}
        />
    {/if}{source} · {displayDate(publishedOn)}
</Meta>

<style>
    img {
        width: 14px;
        height: 14px;
        margin-right: 6px;
        border-radius: 3px;
        vertical-align: -2px;
    }
</style>
