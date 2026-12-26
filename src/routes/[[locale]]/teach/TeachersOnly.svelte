<script lang="ts">
    import Spinning from '#components/app/Spinning.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import { getUser, isAuthenticated } from '#components/project/Contexts.ts';
    import { forgetTokenRefresh } from '#db/creators/getClaim.ts';
    import { isTeacher } from '#db/projects/Moderation.ts';
    import TeacherRequest from './TeacherRequest.svelte';

    let { children } = $props();

    let user = getUser();

    /** Counts approvals seen while this page is open, so the claim is asked
     *  for again: a claim reaches a session only in a new token. */
    let approvals = $state(0);
</script>

<!-- No heading here: each page renders its own, so a refusal would otherwise show two. -->

{#if $user === undefined}
    <Spinning />
{:else if !isAuthenticated($user)}
    <MarkupHTMLView markup={(l) => l.ui.page.teach.error.login} />
{:else}
    {#key approvals}
        {#await isTeacher($user)}
            <Spinning />
        {:then claim}
            {#if !claim}
                <TeacherRequest
                    uid={$user.uid}
                    email={$user.email}
                    verified={$user.emailVerified}
                    refreshed={approvals > 0}
                    approved={() => {
                        forgetTokenRefresh();
                        approvals += 1;
                    }}
                />
            {:else}
                {@render children()}
            {/if}
        {:catch}
            <MarkupHTMLView markup={(l) => l.ui.page.teach.error.offline} />
        {/await}
    {/key}
{/if}
