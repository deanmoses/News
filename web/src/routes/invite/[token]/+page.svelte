<!--
  @component

  Creates a passkey from an invite link, once the Worker says the link is still good
-->
<script lang="ts">
    import { page } from '$app/state';
    import AuthPage from '#lib/auth/AuthPage.svelte';
    import { errorText } from '#lib/auth/api.ts';
    import { checkInvite, createPasskey } from '#lib/auth/passkeys.ts';

    let token = $derived(page.params.token ?? '');
    let invite = $derived(checkInvite(token));
    let working = $state(false);
    let message = $state('');

    /** Loads the front page afresh once the passkey exists and has logged the reader in. */
    async function create(): Promise<void> {
        working = true;
        message = '';
        try {
            await createPasskey(token);
            location.assign('/');
        } catch (error) {
            message = errorText(error);
            working = false;
        }
    }

    function onCreate(): void {
        void create();
    }
</script>

<AuthPage>
    {#await invite}
        <p>Checking invite…</p>
    {:then check}
        {#if check.live}
            <p>Create a passkey on this device to log in as <b>{check.username}</b>.</p>
            <p><button disabled={working} onclick={onCreate} type="button">Create passkey</button></p>
            {#if message !== ''}
                <p role="alert">{message}</p>
            {/if}
        {:else}
            <p role="alert">{check.message}</p>
            <p>If you've already created a passkey, <a href="/login">log in with it</a>.</p>
        {/if}
    {:catch error}
        <p role="alert">Couldn't check this invite: {errorText(error)}</p>
    {/await}
</AuthPage>
