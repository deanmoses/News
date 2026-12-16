<!--
  @component

  Logs the user in with a passkey, or out. One sent here by the page that connects an app goes back to it once logged
  in, at once if they already were
-->
<script lang="ts">
    import AuthPage from '#lib/auth/AuthPage.svelte';
    import Button from '#lib/ui/Button.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import { page } from '$app/state';
    import { errorText } from '#lib/http.ts';
    import { approvalAfterLogin } from '#lib/auth/next.ts';
    import { currentUser, logIn, logOut } from '#lib/auth/passkeys.ts';

    const next = approvalAfterLogin(page.url);
    const username = whoIsHere();
    let working = $state(false);
    let message = $state('');

    /** The user's name, or null; one who is only passing through to connect an app is sent on, and never answered. */
    async function whoIsHere(): Promise<string | null> {
        const name = await currentUser();
        if (name === null || next === null) return name;
        location.replace(next);
        return Promise.withResolvers<null>().promise;
    }

    /**
     * Loads the reading view afresh once the session has changed, or the page the user was on the way to; stays, saying
     * why, when it could not.
     */
    async function changeSession(change: () => Promise<void>): Promise<void> {
        working = true;
        message = '';
        try {
            await change();
            location.assign(next ?? '/');
        } catch (error) {
            message = errorText(error);
            working = false;
        }
    }
</script>

<AuthPage>
    {#await username then name}
        {#if name === null}
            <p class="motto">Only the news <em>you</em> care about</p>
            <p>
                <Button disabled={working} onclick={() => void changeSession(logIn)} look="pill">
                    Log in with passkey
                </Button>
            </p>
            <p><Meta>By invitation only · <InlineLink href="/about">About</InlineLink></Meta></p>
        {:else}
            <p>You're logged in.</p>
            <p><Button disabled={working} onclick={() => void changeSession(logOut)} look="pill">Log out</Button></p>
        {/if}
    {:catch error}
        <p role="alert">Couldn't check whether you're logged in: {errorText(error)}</p>
    {/await}
    {#if message !== ''}
        <p role="alert">{message}</p>
    {/if}
</AuthPage>

<style>
    .motto {
        margin-bottom: 12px;
        font-size: var(--fs-title);
    }
</style>
