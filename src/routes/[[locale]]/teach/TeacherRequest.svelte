<!-- Ask to become a teacher, and see where the request stands. It replaced a
     link to a form outside the app, which a person then had to copy from. -->
<script lang="ts">
    import Notice from '#components/app/Notice.svelte';
    import Spinning from '#components/app/Spinning.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import { getAnnouncer } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import TextBox from '#components/widgets/TextBox.svelte';
    import { Creator } from '#db/creators/CreatorDatabase.ts';
    import { locales } from '#db/Database.ts';
    import {
        MaxTeacherRequestLength,
        requestTeacher,
        watchTeacherRequest,
    } from '#db/teachers/teacherRequest.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';
    import type { TeacherRequestStatus } from 'shared-types';
    import { onMount } from 'svelte';

    let {
        uid,
        email,
        verified,
        refreshed,
        approved,
    }: {
        uid: string;
        /** The account's address, which decides whether it may ask at all. */
        email: string | null;
        verified: boolean;
        /** Whether the claim was already asked for again after an approval. An
         *  approved request with no claim is then one whose privilege was
         *  taken away since, and asking again would only loop. */
        refreshed: boolean;
        /** Called when the request is approved, so the page can ask again
         *  whether this account may teach. */
        approved: () => void;
    } = $props();

    /** Undefined until the request has been read; null when there is none. */
    let status: TeacherRequestStatus | null | undefined = $state(undefined);
    let about = $state('');
    let loading = $state(false);
    let error: LocaleTextAccessor | undefined = $state(undefined);

    /**
     * Whether this account has a mailbox, which a teacher must. Said before
     * anything is written, so nobody composes an answer that can't be sent. The
     * server decides again, and also knows the account's age.
     */
    const eligible = $derived(
        email !== null && !Creator.isUsername(email) && verified,
    );

    const announce = getAnnouncer();

    function say(
        kind: 'teacher-request' | 'ignored',
        text: LocaleTextAccessor,
    ) {
        if (announce && $announce)
            $announce(
                kind,
                $locales.getLanguages()[0],
                $locales.getPrimaryPlainText(text),
            );
    }

    onMount(() => {
        let stop: (() => void) | undefined;
        let left = false;
        void watchTeacherRequest(uid, (now) => {
            status = now;
            if (now === 'approved' && !refreshed) approved();
        }).then((unsubscribe) => {
            if (left) unsubscribe();
            else stop = unsubscribe;
        });
        return () => {
            left = true;
            stop?.();
        };
    });

    async function ask() {
        if (!eligible || about.trim() === '') return;
        loading = true;
        error = undefined;
        const result = await requestTeacher(about);
        loading = false;
        if (result.error === undefined) {
            // The listener will say so too; this covers a page that can't listen.
            status = result.status ?? 'pending';
            if (status === 'approved' && !refreshed) approved();
            else say('teacher-request', (l) => l.ui.page.teach.request.pending);
            return;
        }
        const said: LocaleTextAccessor =
            result.error === 'ineligible'
                ? (l) => l.ui.page.teach.request.ineligible
                : result.error === 'daily'
                  ? (l) => l.ui.page.login.error.dailyLimit
                  : result.error === 'unverified'
                    ? (l) => l.ui.page.login.error.unverified
                    : (l) => l.ui.page.teach.request.failed;
        error = said;
        say('ignored', said);
    }
</script>

{#if status === undefined}
    <Spinning />
{:else if status === 'pending'}
    <Notice>
        <div data-testid="teacher-request-pending">
            <MarkupHTMLView markup={(l) => l.ui.page.teach.request.pending} />
        </div>
    </Notice>
{:else if status === 'denied'}
    <!-- No form: a request is turned down for who is asking, not for what they
         wrote, so writing more would not change it. -->
    <Notice>
        <div data-testid="teacher-request-denied">
            <MarkupHTMLView markup={(l) => l.ui.page.teach.request.denied} />
        </div>
    </Notice>
{:else}
    <div class="stack">
        {#if !eligible}
            <Notice>
                <div data-testid="teacher-request-ineligible">
                    <MarkupHTMLView
                        markup={(l) => l.ui.page.teach.request.ineligible}
                    />
                </div>
            </Notice>
        {/if}
        <MarkupHTMLView markup={(l) => l.ui.page.teach.error.teacher} />
        <form class="stack" onsubmit={(event) => event.preventDefault()}>
            <TextBox
                id="teacher-request-about"
                description={(l) => l.ui.page.teach.request.about.description}
                placeholder={(l) => l.ui.page.teach.request.about.placeholder}
                bind:text={about}
                maxlength={MaxTeacherRequestLength}
                minrows={4}
                active={eligible && !loading}
            />
            <div class="control-row">
                {#if loading}
                    <Spinning />
                {:else}
                    <Button
                        background
                        submit
                        tip={(l) => l.ui.page.teach.request.submit.tip}
                        label={(l) => l.ui.page.teach.request.submit.label}
                        active={eligible && about.trim() !== ''}
                        action={ask}
                        testid="teacher-request-button"
                    />
                {/if}
            </div>
        </form>
        {#if error}
            <Notice><MarkupHTMLView markup={error} /></Notice>
        {/if}
    </div>
{/if}
