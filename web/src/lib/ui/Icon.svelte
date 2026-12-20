<!--
  @component

  One of the app's line-drawn icons, in the colour of the text around it. It says nothing to a screen reader: what it
  stands for is its button's or its row's to say.
-->
<script lang="ts">
    import type { IconName } from './icons.ts';

    interface Props {
        name: IconName;
        /** Its width and height, in pixels. */
        size?: number;
        /** Whether it stands in a line of text, as a word does. */
        inline?: boolean;
    }

    /** A thumb pointing up. The icon of the preferences has it twice, the second turned over to point down. */
    const THUMB =
        'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.7l1.4-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3';

    let { name, size = 20, inline = false }: Props = $props();
</script>

<svg style:width="{size}px" style:height="{size}px" class:inline aria-hidden="true" viewBox="0 0 24 24">
    {#if name === 'read'}
        <rect class="fill" height="7.5" rx="1.2" width="7.5" x="3.5" y="5" />
        <path d="M14.5 6h6M14.5 11.5h6M4 16h16.5M4 20h10" />
    {:else if name === 'watch'}
        <rect height="13" rx="4" width="19" x="2.5" y="5.5" />
        <path class="fill" d="M10 9.2v5.6l5-2.8z" />
    {:else if name === 'listen'}
        <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
        <rect height="6.5" rx="1.8" width="4.5" x="3" y="14" />
        <rect height="6.5" rx="1.8" width="4.5" x="16.5" y="14" />
    {:else if name === 'search'}
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m15.5 15.5 5 5" />
    {:else if name === 'status'}
        <path d="M2.5 12.5H7l3-7.5 4.5 14 3-6.5h4" />
    {:else if name === 'sources'}
        <path d="M5 5a14 14 0 0 1 14 14M5 11.5a7.5 7.5 0 0 1 7.5 7.5" />
        <circle class="fill" cx="6.2" cy="17.8" r="1.3" />
    {:else if name === 'people'}
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 19.5a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 13.8a6.5 6.5 0 0 1 3.5 5.7" />
    {:else if name === 'book'}
        <path
            d="M12 6.5C10 4.8 6.5 4.3 3 4.5v13.8c3.5-.2 7 .3 9 2 2-1.7 5.5-2.2 9-2V4.5c-3.5-.2-7 .3-9 2zM12 6.5v13.8"
        />
    {:else if name === 'heart'}
        <path
            class="fill"
            d="M12 20.5C7 16.6 3 13.2 3 9.2A4.7 4.7 0 0 1 7.7 4.5c1.8 0 3.4 1 4.3 2.6.9-1.6 2.5-2.6 4.3-2.6A4.7 4.7 0 0 1 21 9.2c0 4-4 7.4-9 11.3z"
        />
    {:else if name === 'star'}
        <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />
    {:else if name === 'eye'}
        <path d="M2.5 12S6 5.5 12 5.5s9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
        <circle cx="12" cy="12" r="3" />
    {:else if name === 'follow'}
        <path d="M12 5v14M5 12h14" />
    {:else if name === 'unfollow'}
        <path d="M5 12h14" />
    {:else if name === 'prefs'}
        <g class="small">
            <path d={THUMB} transform="scale(.56)" />
            <path d={THUMB} transform="translate(24 24) scale(-.56)" />
        </g>
    {:else if name === 'like'}
        <path d={THUMB} />
    {:else if name === 'dislike'}
        <path d={THUMB} transform="rotate(180 12 12)" />
    {:else if name === 'assistant'}
        <path d="M6.5 4.5h11a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H12l-4.5 4v-4h-1a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3z" />
    {:else if name === 'menu'}
        <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    {:else if name === 'more'}
        <path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3" />
    {:else if name === 'down'}
        <path d="m6 9.5 6 6 6-6" />
    {:else if name === 'help'}
        <circle cx="12" cy="12" r="9.5" />
        <path d="M9.3 9.4a2.75 2.75 0 1 1 4.3 2.3c-1 .7-1.6 1.2-1.6 2.3M12 17.1v.1" />
    {:else if name === 'logout'}
        <path d="M10 4H6.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2H10M15 7.5l4.5 4.5-4.5 4.5M19.5 12H10" />
    {:else if name === 'good'}
        <circle cx="12" cy="12" r="9.5" />
        <path d="m7.5 12.5 3 3 6-6.5" />
    {:else if name === 'running'}
        <circle cx="12" cy="12" r="9.5" />
        <path d="M12 7v5l3 2" />
    {:else if name === 'failed'}
        <circle cx="12" cy="12" r="9.5" />
        <path d="m8.5 8.5 7 7m0-7-7 7" />
    {:else if name === 'accept'}
        <path d="m5 12.5 4.5 4.5L19 7.5" />
    {:else if name === 'reject'}
        <path d="m6.5 6.5 11 11m0-11-11 11" />
    {:else if name === 'trial'}
        <!-- A flask: something is being tried. -->
        <path d="M8.5 3h7M10 3v6.5L4.8 18.4A1.7 1.7 0 0 0 6.3 21h11.4a1.7 1.7 0 0 0 1.5-2.6L14 9.5V3M7.6 14.5h8.8" />
    {:else if name === 'edit'}
        <path d="m4 20 1-4.5L16.5 4 20 7.5 8.5 19z" />
    {:else if name === 'remove'}
        <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" />
    {:else if name === 'handle'}
        <path d="M5 9h14M5 15h14" />
    {:else}
        <path d="M12 3.5 2.5 20h19z" />
        <path d="M12 10v4.5M12 17.4v.1" />
    {/if}
</svg>

<style>
    svg {
        display: block;
        flex: none;
        fill: none;
        stroke: currentcolor;
        stroke-linecap: round;
        stroke-linejoin: round;
        stroke-width: 1.7;
    }

    .inline {
        display: inline-block;
        vertical-align: -2px;
    }

    /* Drawn at about half size, and its lines with it, so they start out thicker. */
    .small {
        stroke-width: 2.6;
    }

    .fill {
        fill: currentcolor;
        stroke-width: 1;
    }
</style>
