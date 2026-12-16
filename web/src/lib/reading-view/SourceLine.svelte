<!--
  @component

  The line over a headline: the source, with its icon where it has one, and the date
-->
<script lang="ts">
    import type { Day } from '@news/shared';
    import { displayDate } from '#lib/dates.ts';
    import Meta from '#lib/ui/Meta.svelte';
    import SiteIcon from './SiteIcon.svelte';

    interface Props {
        source: string;
        /** The address of the source's icon, or null for one with none. */
        icon: string | null;
        publishedOn: Day;
    }

    let { source, icon, publishedOn }: Props = $props();
</script>

<Meta block><SiteIcon {icon} />{source} · {displayDate(publishedOn)}</Meta>
