<!-- The people who asked to teach, for a superuser to approve or deny, one at a
     time or all at once. Asked for apart from the roster above, which waits on
     a sweep of every account. -->
<script lang="ts">
    import Link from '#components/app/Link.svelte';
    import Notice from '#components/app/Notice.svelte';
    import Spinning from '#components/app/Spinning.svelte';
    import Subheader from '#components/app/Subheader.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import Button from '#components/widgets/Button.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import {
        decideTeacherRequests,
        getTeacherRequests,
    } from '#db/admin/teacherRequests.ts';
    import type { PendingTeacherRequest } from 'shared-types';
    import { onMount } from 'svelte';

    /** Undefined while asking, null if we couldn't. */
    let requests: PendingTeacherRequest[] | undefined | null =
        $state(undefined);
    let more = $state(false);
    /** Whether a decision is being written, so nothing is pressed twice. */
    let saving = $state(false);
    let failed = $state(false);

    async function load() {
        requests = undefined;
        try {
            const result = await getTeacherRequests();
            requests = result.requests;
            more = result.more;
        } catch (error) {
            console.error(error);
            requests = null;
        }
    }

    onMount(() => void load());

    async function decide(uids: string[], approve: boolean) {
        if (uids.length === 0) return;
        saving = true;
        failed = false;
        try {
            const { decided } = await decideTeacherRequests({ uids, approve });
            const left = (requests ?? []).filter(
                (request) => !decided.includes(request.uid),
            );
            requests = left;
            // One left undecided was settled by someone else or could not be
            // written, and only the server knows which, so ask it again.
            if (decided.length < uids.length || (left.length === 0 && more))
                await load();
        } catch (error) {
            console.error(error);
            failed = true;
        } finally {
            saving = false;
        }
    }
</script>

<Subheader text={(l) => l.ui.page.admin.requests.header} />
<MarkupHTMLView markup={(l) => l.ui.page.admin.requests.prompt} />
{#if requests === undefined}
    <Spinning />
{:else if requests === null}
    <MarkupHTMLView markup={(l) => l.ui.page.admin.error.offline} />
{:else if requests.length === 0}
    <div data-testid="teacher-requests-none">
        <MarkupHTMLView markup={(l) => l.ui.page.admin.requests.none} />
    </div>
{:else}
    {#if failed}
        <Notice>
            <MarkupHTMLView markup={(l) => l.ui.page.admin.error.save} />
        </Notice>
    {/if}
    <Button
        background
        tip={(l) => l.ui.page.admin.requests.all.tip}
        label={(l) => l.ui.page.admin.requests.all.label}
        active={!saving}
        action={() =>
            decide(
                (requests ?? []).map((request) => request.uid),
                true,
            )}
        testid="teacher-requests-approve-all"
    />
    <table>
        <thead>
            <tr>
                <th scope="col"
                    ><LocalizedText path={(l) => l.ui.page.admin.creator} /></th
                >
                <th scope="col"
                    ><LocalizedText path={(l) => l.ui.page.admin.email} /></th
                >
                <th scope="col"
                    ><LocalizedText
                        path={(l) => l.ui.page.admin.requests.about}
                    /></th
                >
                <th scope="col"></th>
            </tr>
        </thead>
        <tbody>
            {#each requests as request (request.uid)}
                <tr data-testid="teacher-request">
                    <th scope="row">{request.username ?? '—'}</th>
                    <td class="written"
                        >{#if request.email}<Link to={`mailto:${request.email}`}
                                >{request.email}</Link
                            >{:else}—{/if}</td
                    >
                    <td class="written">{request.about}</td>
                    <td>
                        <div class="control-row decide">
                            <Button
                                background
                                tip={(l) =>
                                    l.ui.page.admin.requests.approve.tip}
                                label={(l) =>
                                    l.ui.page.admin.requests.approve.label}
                                active={!saving}
                                action={() => decide([request.uid], true)}
                            />
                            <Button
                                background
                                tip={(l) => l.ui.page.admin.requests.deny.tip}
                                label={(l) =>
                                    l.ui.page.admin.requests.deny.label}
                                active={!saving}
                                action={() => decide([request.uid], false)}
                            />
                        </div>
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
    {#if more}
        <MarkupHTMLView markup={(l) => l.ui.page.admin.requests.more} />
    {/if}
{/if}

<style>
    table {
        margin-block-start: var(--wordplay-spacing);
    }

    th,
    td {
        font-size: var(--wordplay-small-font-size);
        text-align: start;
        vertical-align: top;
        padding-inline-end: var(--wordplay-spacing);
        padding-block-end: var(--wordplay-spacing-half);
    }

    /* Side by side however narrow the column: stacked, each row is two tall. */
    .decide {
        flex-wrap: nowrap;
    }

    /* What someone wrote and their address are theirs, and worth copying. */
    .written {
        user-select: text;
        -webkit-user-select: text;
    }
</style>
