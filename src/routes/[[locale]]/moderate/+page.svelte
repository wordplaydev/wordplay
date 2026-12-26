<script lang="ts">
    import ModerationFlags from '#components/moderation/ModerationFlags.svelte';
    import Header from '#components/app/Header.svelte';
    import PageHeader from '#components/app/PageHeader.svelte';
    import Page from '#components/app/Page.svelte';
    import Title from '#components/widgets/Title.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import ProjectView from '#components/project/ProjectView.svelte';
    import Checkbox from '#components/widgets/Checkbox.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import {
        FieldPath,
        and,
        collection,
        doc,
        getDoc,
        getDocs,
        limit,
        or,
        orderBy,
        query,
        startAfter,
        where,
        type DocumentData,
        type QueryDocumentSnapshot,
    } from 'firebase/firestore';
    import { onMount } from 'svelte';
    import { writable } from 'svelte/store';
    import Notice from '#components/app/Notice.svelte';
    import Spinning from '#components/app/Spinning.svelte';
    import { getUser, setConceptPath } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import { DB, disconnected } from '#db/Database.ts';
    import { Projects } from '#db/projects/Projects.ts';
    import { firestore } from '#db/firebase.ts';
    import type { ModerationState } from '#db/projects/Moderation.ts';
    import { Flags, isModerator, withFlag } from '#db/projects/Moderation.ts';
    import { awaitsReview } from './awaitsReview';
    import type Project from '#db/projects/Project.ts';
    import { ProjectsCollection } from '#db/projects/ProjectsDatabase.svelte.ts';
    import moderate from '#db/moderation/moderate.ts';
    import { curatesAnyGallery, isReviewer } from '#db/moderation/reviewer.ts';
    import {
        StrikesCollection,
        StrikesUntilBanned,
    } from '#db/creators/strikes.svelte.ts';
    import ConfirmButton from '#components/widgets/ConfirmButton.svelte';
    import Mode from '#components/widgets/Mode.svelte';
    import GalleryQueue from './GalleryQueue.svelte';
    import HowToQueue from './HowToQueue.svelte';
    import KitQueue from './KitQueue.svelte';
    import ReportQueue from './ReportQueue.svelte';
    import { Creator } from '#db/creators/CreatorDatabase.ts';
    import { mayUseEmail } from '#db/creators/handle.svelte.ts';

    /** Which queue is showing. Projects first: it's the older and busier one,
     *  and it's the one a platform moderator lands on. Someone who only curates
     *  starts on messages, since the other two aren't theirs. */
    /** The queues, in the order `moderation.queue` labels them. Indexed rather than
     *  branched on, so a queue added here can't silently relabel the others. */
    const ModerationQueues = [
        'projects',
        'galleries',
        'kits',
        // Beside the other two listing queues, because that is what it is: three
        // queues that answer "may this be listed" and then one that answers
        // "has someone asked for a look". `moderation.queue` is a positional
        // tuple and `locales-fix` only ever pads it by appending, so putting this
        // here meant moving every locale's existing fourth string to fifth by
        // hand — the same thing `kits` needed, and worth it for the same reason.
        'how-tos',
        'messages',
    ] as const;

    let queue: (typeof ModerationQueues)[number] = $state('projects');

    /** Where reports of public content live. Only moderators can read them. */
    const ReportsCollection = 'reports';
    /** How many unresolved reports to look at when finding the next one, so a
     *  moderator can pass on several in a row. */
    const ReportsPerLook = 20;
    /** How many unmoderated projects one read brings back. The rest of a batch
     *  comes up without a wait, which is most of what a moderator waited on. */
    const ProjectsPerLook = 10;

    /** A fresh decision id. Matches Database.getWriterID()'s guarded approach
     *  rather than pulling `uuid` into a route: `crypto.randomUUID` is missing
     *  on older Safari and in some non-secure contexts. */
    function newDecisionID(): string {
        return typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `d-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    }

    const user = getUser();

    /** Moderator if the user's "mod" custom claim is true */
    let moderator: boolean | undefined = $state(undefined);
    $effect(() => {
        if ($user) {
            isModerator($user).then((mod) => {
                moderator = mod;
            });
        } else {
            moderator = false;
        }
    });

    /** Whether this creator curates any gallery, and so is responsible for
     *  reviewing what's reported in it. Distinct from the `mod` claim: a
     *  curator moderates their own gallery and nothing else, which is why
     *  they see one queue and a moderator sees three. */
    const curator = $derived(curatesAnyGallery($user?.uid));

    /** Someone with nothing to review at all doesn't belong here. */
    const allowed = $derived(isReviewer(moderator === true, $user?.uid));

    /** Whether this reviewer has no mailbox to write to. `mayUseEmail` gates the
     *  invitation rather than the fact: someone below the age of consent cannot
     *  act on it. */
    const needsAddress = $derived(
        $user !== null &&
            $user !== undefined &&
            Creator.isUsername($user.email ?? '') &&
            mayUseEmail(),
    );

    // A curator who isn't a moderator has only one queue, so start them on it
    // rather than on an empty projects queue they can't act on.
    $effect(() => {
        if (moderator === false && curator) queue = 'messages';
    });

    /** The cursor into the unmoderated queue; undefined once it's exhausted.
     *  Only ever a position, never a signal about what's on screen — a
     *  reported project jumps the queue without touching it, and overloading
     *  it left the whole panel stuck on a spinner. */
    let lastBatch: QueryDocumentSnapshot<DocumentData> | null | undefined =
        $state(null);
    /** Whether we're still looking for something to review. */
    let loading = $state(true);
    /** Whether there's nothing left to review. */
    let done = $state(false);
    let project: Project | undefined = $state(undefined);

    /** Whether the project queue has a project up, which is the one state where
     *  ProjectView is mounted — and it titles the document itself, so this page
     *  must not also, or two <title> elements race to name the tab. */
    const reviewingProject = $derived(
        moderator === true &&
            queue === 'projects' &&
            lastBatch !== undefined &&
            project !== undefined,
    );

    let newFlags: ModerationState | undefined = $state();

    /** Whether someone reported the project being shown. */
    let reported = $state(false);
    /** Reported projects this moderator passed on. Reports jump the queue by
     *  always asking for the oldest unresolved one, so without this, skipping a
     *  reported project just showed it again — the only way past it was to
     *  decide it. Kept in memory rather than resolving the report, since
     *  passing on something isn't the same as having handled it. */
    const skipped = new Set<string>();
    /** Identifies the decision being made about the project on screen, so
     *  submitting it twice warns its creator once. Set once per project shown
     *  and deliberately not regenerated by `save()`: a failed submission leaves
     *  the moderator on the same project, and pressing submit again is the
     *  obvious next move — but the call may have succeeded with only its
     *  response lost, and a spurious third warning is a ban. */
    let decision = $state('');
    /** Whether the moderator's decision attaches a warning to the creator. */
    let warnCreator = $state(true);
    /** Warnings this creator already has. */
    let ownerStrikes = $state(0);
    /** Whether the decision on screen finds anything wrong. A decision that
     *  clears a project never warns anyone, whatever the checkbox says. */
    let violates = $derived(
        Object.values(newFlags ?? {}).some((state) => state === true),
    );

    let moderatedCount = $state(0);
    let unmoderatedCount = $state(0);
    /** Projects already read and not yet shown, oldest first. */
    let waiting: QueryDocumentSnapshot<DocumentData>[] = [];
    /** True while a project read earlier is checked against the cloud, so a
     *  decision can't be sent about one somebody else has since decided. */
    let confirming = $state(false);
    // True while a flag write is in flight, to disable the controls so a
    // moderator can't double-submit or skip past an unsaved decision.
    let saving = $state(false);
    onMount(async () => {
        try {
            await nextBatch();
        } catch (error) {
            console.error(error);
            lastBatch = undefined;
        }
    });

    // Create a concept path for children
    setConceptPath(writable([]));

    /**
     * A read, with one retry when the first attempt fails on connectivity.
     *
     * The first reads a freshly loaded page makes are the ones most likely to
     * lose their race with DB.read's budget: the app's own start-up work can
     * hold the main thread long enough that the response callback doesn't get
     * to run, which Safari reaches far more often than Chrome. This page opens
     * with two such reads back to back, and losing either one cost reported
     * content the priority this queue exists to give it. Anything that isn't a
     * connectivity failure — a rule saying no, a malformed query — answers the
     * same way twice, so it's rethrown on the spot.
     */
    async function readRetrying<T>(read: () => Promise<T>): Promise<T> {
        try {
            return await DB.read(read());
        } catch (error) {
            if (!DB.isConnectivityError(error)) throw error;
            return await DB.read(read());
        }
    }

    /**
     * The next reported project, if any. Reports come first: someone took the
     * trouble to say this one needs looking at, which is a much better signal
     * than "oldest unmoderated".
     *
     * Reports are read once per batch rather than kept in a listener — this
     * page is a queue a moderator works through, not a live feed.
     */
    async function nextReported(): Promise<string | undefined> {
        if (firestore === undefined) return undefined;
        // The closure below defers the read, so hold the checked handle:
        // narrowing doesn't reach inside a callback.
        const db = firestore;
        try {
            const reports = await readRetrying(() =>
                getDocs(
                    query(
                        collection(db, ReportsCollection),
                        // Only what this queue is responsible for (#938). A
                        // report about a private gallery's chat is its curators'
                        // to review, and the rules would refuse it here anyway.
                        where('platform', '==', true),
                        where('resolved', '==', false),
                        orderBy('time'),
                        // Enough to see past the ones passed on this session.
                        // Reports are rare, so this is one small read either way.
                        limit(ReportsPerLook),
                    ),
                ),
            );
            for (const doc of reports.docs) {
                // This queue reviews whole projects; a report about a gallery,
                // a how-to, or a chat message is worked from its own queue.
                if (doc.data()?.kind !== 'project') continue;
                const project = doc.data()?.subject;
                if (typeof project === 'string' && !skipped.has(project))
                    return project;
            }
            return undefined;
        } catch {
            // A failure here just means falling back to the unmoderated
            // queue — it's a prioritization, not the work itself.
            return undefined;
        }
    }

    async function nextBatch() {
        loading = true;
        // Every project reaches the screen through here, so this is one id per
        // time a moderator is shown something to decide about. A project that
        // comes up for review again gets a new one, which is right: it was
        // published again, so breaking the rules again is a second warning.
        decision = newDecisionID();
        // A check still in flight is about the project this one replaces.
        confirming = false;
        try {
            await findNext();
        } finally {
            loading = false;
        }
    }

    async function findNext() {
        if (firestore === undefined) {
            done = true;
            return;
        }
        const db = firestore;

        // Reported content jumps the queue.
        reported = false;
        const reportedID = await nextReported();
        if (reportedID !== undefined) {
            let doc;
            try {
                doc = await readRetrying(() =>
                    getDocs(
                        query(
                            collection(db, ProjectsCollection),
                            where('id', '==', reportedID),
                            limit(1),
                        ),
                    ),
                );
            } catch (error) {
                // We know a report is waiting and couldn't fetch what it names.
                // Say so and stop: falling through to the unmoderated queue
                // would quietly show other work in its place, and skipping it
                // would mark a reachable project unactionable for the session
                // over one failed read.
                DB.reportBanner((l) => l.ui.banner.loadFailed, error);
                return;
            }
            const data = doc.docs[0]?.data();
            if (data !== undefined) {
                project = await Projects.parseProject(data);
                if (project) {
                    newFlags = project.getFlags();
                    reported = true;
                    await loadOwnerStrikes();
                    return;
                }
            }
            // A report naming a project that's gone or won't parse can't be
            // acted on, and resolving it would claim it was. Pass it over for
            // this session so it doesn't cost a read on every advance.
            skipped.add(reportedID);
        }

        // A project read with an earlier batch comes up at once.
        const held = waiting.shift();
        if (held !== undefined) {
            unmoderatedCount = waiting.length + 1;
            project = await Projects.parseProject(held.data());
            if (project) {
                newFlags = project.getFlags();
                void confirm(held, decision);
                await loadOwnerStrikes();
            }
            return;
        }

        const unmoderated = query(
            collection(firestore, ProjectsCollection),
            // Construct a query for each flag to find any project that has a null flag.
            and(
                where('public', '==', true),
                or(
                    ...Array.from(Object.keys(Flags)).map((flag) =>
                        where(new FieldPath('flags', flag), '==', null),
                    ),
                ),
            ),
            orderBy('timestamp'),
            ...(lastBatch ? [startAfter(lastBatch)] : []),
            limit(ProjectsPerLook),
        );
        // Wrap in read() so an unreachable backend fails fast (and trips the
        // connection banner) instead of hanging the moderation queue.
        let documentSnapshots;
        try {
            documentSnapshots = await DB.read(getDocs(unmoderated));
        } catch (error) {
            // Unlike a background read, this one is user-initiated: a moderator
            // opened a tool whose entire content is this queue, so the failure
            // belongs on screen.
            DB.reportBanner((l) => l.ui.banner.loadFailed, error);
            return;
        }

        // Remember the last document. Nothing left means the queue is empty.
        lastBatch = documentSnapshots.docs[documentSnapshots.docs.length - 1];
        const [first, ...rest] = documentSnapshots.docs;
        if (first === undefined) {
            done = true;
            project = undefined;
            return;
        }
        waiting = rest;
        unmoderatedCount = documentSnapshots.docs.length;

        project = await Projects.parseProject(first.data());

        if (project) {
            newFlags = project.getFlags();
            await loadOwnerStrikes();
        }
    }

    /**
     * Read again a project that was read with an earlier batch, and pass over
     * it if it no longer needs a decision. Two moderators are handed the same
     * oldest projects, and each decision that finds fault is a warning.
     */
    async function confirm(
        held: QueryDocumentSnapshot<DocumentData>,
        showing: string,
    ) {
        confirming = true;
        try {
            const current = await DB.read(getDoc(held.ref));
            // Something else came up while this was being read.
            if (decision !== showing) return;
            if (!awaitsReview(current.data())) {
                confirming = false;
                await nextBatch();
            }
        } catch {
            // Not knowing is no reason to hold the project back: the read that
            // found it said it was waiting.
        } finally {
            if (decision === showing) confirming = false;
        }
    }

    /** How many warnings this project's owner already has, so the moderator
     *  can see what one more would do before they do it. Readable here because
     *  the rules let moderators read anyone's record. */
    async function loadOwnerStrikes() {
        ownerStrikes = 0;
        const owner = project?.getOwner();
        if (firestore === undefined || !owner) return;
        try {
            const record = await DB.read(
                getDoc(doc(firestore, StrikesCollection, owner)),
            );
            const count = record.data()?.count;
            ownerStrikes = typeof count === 'number' ? count : 0;
        } catch {
            // Not knowing the count means the consequence text stays generic;
            // it must not stop a moderator from deciding.
            ownerStrikes = 0;
        }
    }

    async function save() {
        if (newFlags === undefined || project === undefined) return;
        if (firestore === undefined) return;
        // Treat any still-undecided (null) flag as "not flagged" before saving.
        let flags = newFlags;
        for (const [flag, state] of Object.entries(newFlags))
            if (state === null) flags = withFlag(flags, flag, false);
        newFlags = flags;

        // Write the flags with write() so the result is definitive: only
        // advance the queue (count + next project) once the write actually
        // lands. The old fire-and-forget edit advanced optimistically even when
        // the write failed, so a moderator could believe a project was handled
        // when it wasn't. On failure we surface a banner and stay put.
        saving = true;
        try {
            // Through the callable rather than a direct write: the decision
            // also warns the creator, takes the project out of public view,
            // resolves any reports about it, and — at the third warning —
            // removes their ability to make anything public. None of that is
            // the client's to do.
            await moderate({
                kind: 'project',
                subject: project.getID(),
                flags,
                strike: warnCreator && violates,
                decision,
            });
        } catch (error) {
            DB.reportBanner((l) => l.ui.banner.saveFailed, error);
            saving = false;
            return;
        }
        saving = false;

        moderatedCount += 1; //increment the moderated count when saved with new flags.
        skip();
    }

    function skip() {
        // Passing on a reported project has to be remembered, or the report
        // query hands back the same one and the button does nothing.
        const id = project?.getID();
        if (reported && id !== undefined) skipped.add(id);
        nextBatch();
    }
</script>

{#if !reviewingProject}
    <Title text={(l) => l.moderation.moderate.header} />
{/if}

<Page>
    {#if moderator !== undefined && !allowed}
        <div class="notmod">
            <PageHeader header={(l) => l.moderation.moderate.header} />
            <p><LocalizedText path={(l) => l.moderation.error.notmod} /></p>
        </div>
    {:else if moderator === true}
        <!-- Two queues, not two pages: they're the same job, and a moderator
             shouldn't have to know a second URL to see the gallery one (#1311).
             A Mode rather than tabs, because the two-pane layout below fills the
             window and a tab panel would have to box it. -->
        <div class="queuechoice">
            <Mode
                modes={(l) => l.moderation.queue}
                choice={ModerationQueues.indexOf(queue)}
                select={(choice) => (queue = ModerationQueues[choice] ?? queue)}
            />
        </div>
    {/if}
    <!-- Reviewing is work someone has to be told about, and an account that
         signs in with a username has a synthesized address no mail can reach —
         so without this, notification email is simply silent for them and
         nothing says why. Only shown to someone old enough to hold an address:
         inviting a creator to add one they are not allowed to have would be
         worse than saying nothing, and SigninMethod already names the day. -->
    {#if allowed && needsAddress}
        <div class="noaddress">
            <Notice markup text={(l) => l.moderation.noAddress} />
        </div>
    {/if}
    {#if allowed && queue === 'messages'}
        {#if $user}
            <ReportQueue uid={$user.uid} moderator={moderator === true} />
        {/if}
    {:else if moderator === true && queue === 'galleries'}
        <GalleryQueue />
    {:else if moderator === true && queue === 'kits'}
        <KitQueue />
    {:else if moderator === true && queue === 'how-tos'}
        <HowToQueue />
    {:else if moderator === true}
        <div class="moderate">
            <div class="flags">
                <!-- A bare Header, not PageHeader: this heads the decision pane
                     inside a two-pane work surface that fills the window, the
                     way the project route does, so there is no trail to put
                     above it. The gate message above is the page, and carries
                     one. -->
                <Header text={(l) => l.moderation.moderate.header} />
                {#if loading}
                    <Spinning />
                {:else if done || project === undefined}
                    <p><LocalizedText path={(l) => l.moderation.done} /></p>
                {:else}
                    <div class="progress-counter">
                        <MarkupHTMLView
                            markup={[
                                (l) => l.moderation.progress,
                                {
                                    moderated: moderatedCount,
                                    remaining: unmoderatedCount,
                                },
                            ]}
                        />
                    </div>
                    {#if reported}
                        <MarkupHTMLView
                            markup={(l) => l.moderation.report.flagged}
                        />
                    {/if}
                    <MarkupHTMLView
                        markup={(l) => l.moderation.moderate.explanation}
                    />
                    <ModerationFlags
                        flags={newFlags ?? project.getFlags()}
                        change={(next) => (newFlags = next)}
                    />
                    {#if violates}
                        <div class="flag">
                            <Checkbox
                                label={(l) => l.moderation.strike.issue}
                                on={warnCreator}
                                id="warn-creator"
                                changed={(value) =>
                                    (warnCreator = value === true)}
                            />
                            <label for="warn-creator"
                                ><LocalizedText
                                    path={(l) => l.moderation.strike.issue}
                                /></label
                            >
                        </div>
                        <!-- Say what this decision does to this person before it's
                         made, not after. -->
                        {#if warnCreator}
                            <MarkupHTMLView
                                markup={[
                                    (l) => l.moderation.strike.consequence,
                                    {
                                        count: ownerStrikes + 1,
                                        remaining: Math.max(
                                            0,
                                            StrikesUntilBanned -
                                                (ownerStrikes + 1),
                                        ),
                                        banning:
                                            ownerStrikes + 1 >=
                                            StrikesUntilBanned,
                                    },
                                ]}
                            />
                        {/if}
                    {/if}
                    <div class="controls">
                        {#if violates && warnCreator}
                            <ConfirmButton
                                enabled={!$disconnected &&
                                    !saving &&
                                    !confirming}
                                tip={(l) =>
                                    l.moderation.strike.confirm.description}
                                prompt={(l) =>
                                    l.moderation.strike.confirm.prompt}
                                action={save}
                                label={(l) => l.moderation.button.submit.label}
                                testid="moderate-submit"
                            />
                        {:else}
                            <Button
                                background
                                active={!$disconnected &&
                                    !saving &&
                                    !confirming}
                                tip={(l) => l.moderation.button.submit.tip}
                                action={save}
                                testid="moderate-submit"
                                label={(l) => l.moderation.button.submit.label}
                            />
                        {/if}
                        <Button
                            background
                            active={!$disconnected && !saving}
                            tip={(l) => l.moderation.button.skip.tip}
                            action={skip}
                            label={(l) => l.moderation.button.skip.label}
                        />
                    </div>
                {/if}
            </div>
            {#if lastBatch === undefined}<div class="big">✔</div
                >{:else if project === undefined}
                <Spinning />
            {:else}
                <ProjectView
                    {project}
                    autofocus={false}
                    editable={false}
                    warn={false}
                />
            {/if}
        </div>
    {/if}
</Page>

<style>
    .notmod,
    .queuechoice {
        padding: var(--wordplay-spacing);
    }

    .moderate {
        display: flex;
        flex-direction: row;
        flex-wrap: nowrap;
        width: 100%;
        height: 100%;
    }

    .flags {
        width: 25vw;
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing);
        padding: var(--wordplay-spacing);
        border-inline-end: var(--wordplay-focus-width) solid
            var(--wordplay-border-color);
        overflow-x: hidden;
        overflow-y: auto;
    }

    .flag {
        display: flex;
        flex-direction: row;
        gap: var(--wordplay-spacing);
        /* `first baseline`, not `normal` (= stretch): a stretched checkbox floats in the
           middle of a rule that wraps, and the first line is the one the box belongs to. */
        align-items: first baseline;
        font-size: medium;
    }

    .controls {
        display: flex;
        flex-direction: row;
        flex-wrap: nowrap;
        gap: var(--wordplay-spacing);
        margin-inline-start: auto;
    }

    .big {
        display: flex;
        align-items: center;
        justify-content: center;
        text-align: center;
        width: 100%;
        font-size: 120pt;
    }
</style>
