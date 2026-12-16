<!--
  @component

  The search, whose words the address holds, so that a reload comes back to it and another page can link to it
-->
<script lang="ts">
    import { onDestroy } from 'svelte';
    import { afterNavigate } from '$app/navigation';
    import { getReading } from '#lib/reading-view/context.ts';
    import Search from '#lib/reading-view/Search.svelte';
    import { addressSearch, leaveSearch } from '#lib/reading-view/steps.ts';

    /** How long the reader has to stop typing before the address takes what the search box holds. */
    const ADDRESS_MS = 300;

    const reading = getReading();
    let addressTimer: ReturnType<typeof setTimeout> | undefined;

    // The search box follows the address wherever the reader did not type it: on a link to the search, on Back and
    // Forward, and on a reload. What they type is already in the box, and is on its way to the address.
    afterNavigate(({ type, to }) => {
        if (type === 'goto') {
            return;
        }
        clearTimeout(addressTimer);
        reading.seek(to?.url.searchParams.get('q') ?? '');
    });

    onDestroy(() => {
        clearTimeout(addressTimer);
        reading.seek('');
    });

    /** Takes what the reader typed: it is searched for, and the address holds it once they pause. */
    function typed(query: string): void {
        reading.seek(query);
        clearTimeout(addressTimer);
        addressTimer = setTimeout(() => {
            addressSearch(query);
        }, ADDRESS_MS);
    }
</script>

<Search onclose={leaveSearch} ontype={typed} {reading} />
