<!--
  @component

  The help page: a few questions, each folded, so that it opens as a short list. Each has an address of its own, such as
  `/help#influence`, which opens that one answer. It asks the Worker for nothing
-->
<script lang="ts">
    import { page } from '$app/state';
    import AboutText from '#lib/AboutText.svelte';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import { CLOSING } from '#lib/wording.ts';

    const { read, skipped } = CLOSING;
</script>

<svelte:head><title>Help</title></svelte:head>

<MaintenancePage current="/help">
    <MaintenanceSection label="What do {read.label} and {skipped.label} do?" open={page.url.hash === '#marks'}>
        <div>
            <p>Both take a story out of your news. Neither affects what stories you’re shown later on.</p>
            <p>
                <Icon name={read.icon} inline size={17} /> <strong>{read.label}</strong> means you’d recommend it. Others
                can see that you did, and it appears in the news of people who follow you.
            </p>
            <p>
                <Icon name={skipped.icon} inline size={17} /> <strong>{skipped.label}</strong> is for everything else,
                whether you read it or not. Nobody else can see your {skipped.label}s.
            </p>
        </div>
    </MaintenanceSection>

    <MaintenanceSection label="How do I influence what stories I see?" open={page.url.hash === '#influence'}>
        <div>
            <p>
                <strong>Choose your news <InlineLink href="/sources">sources</InlineLink>.</strong> Follow the ones you
                want. <InlineLink href="/assistant">Connecting an AI</InlineLink> and talking to it about what sources might
                interest you is a good way to find great news for you.
            </p>
            <p>
                <strong>Express your <InlineLink href="/prefs">preferences</InlineLink>.</strong> Describe yourself, what
                you like and what you dislike, in plain English. Stories that match a dislike are left out.
            </p>
            <p>
                <strong>Follow <InlineLink href="/people">people</InlineLink>.</strong> Stories they <Icon
                    name={read.icon}
                    inline
                    size={17}
                />
                {read.label.toLowerCase()} appear in your news.
            </p>
        </div>
    </MaintenanceSection>

    <MaintenanceSection label="Where did a story go?" open={page.url.hash === '#missing'}>
        <div>
            <p>
                The quickest way to find a story is <InlineLink href="/search">search</InlineLink>. It finds stories
                that were Left out and that you swiped on.
            </p>
            <p>Otherwise, look in the sections at the end of your reading view:</p>
            <ul>
                <li>
                    <strong>{read.section}</strong> and <strong>{skipped.section}</strong> have the stories you swiped on.
                </li>
                <li>
                    <strong>Left out</strong> has the stories that matched a dislike or ranked too low. It also has those
                    that have aged out.
                </li>
            </ul>
            <p>When several sources cover the same story, you see it once, with links to each version.</p>
        </div>
    </MaintenanceSection>

    <MaintenanceSection label="What makes Mo News different?" open={page.url.hash === '#different'}>
        <AboutText />
    </MaintenanceSection>
</MaintenancePage>

<style>
    div {
        display: grid;
        gap: 14px;
    }

    ul {
        display: grid;
        gap: 8px;
        padding-left: 22px;
        list-style: disc;
    }
</style>
