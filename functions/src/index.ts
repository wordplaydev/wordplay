import type { UserIdentifier } from 'firebase-admin/auth';
import { initializeApp } from 'firebase-admin/app';
import {
    onDocumentCreated,
    onDocumentDeleted,
    onDocumentWritten,
} from 'firebase-functions/v2/firestore';
import { onCall, onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type {
    AnalyzeLocalizationInputs,
    ChangeUsernameInputs,
    ChangeUsernameOutput,
    ClaimGalleryPathInputs,
    ReleaseGalleryPathInputs,
    ReleaseGalleryPathOutput,
    RepostHowToInputs,
    SyncChatParticipantsInputs,
    SyncChatParticipantsOutput,
    RepostHowToOutput,
    UnrepostHowToInputs,
    UnrepostHowToOutput,
    ClaimGalleryPathOutput,
    ClaimUsernameInputs,
    ClaimUsernameOutput,
    GalleryPathAvailableInputs,
    GalleryPathAvailableOutput,
    FindCreatorInputs,
    FindCreatorOutput,
    JoinAccountInputs,
    JoinAccountOutput,
    SendSigninLinkInputs,
    SendSigninLinkOutput,
    SwitchToPasswordInputs,
    SwitchToPasswordOutput,
    UsernameAvailableInputs,
    UsernameAvailableOutput,
    ResetStudentPasswordInputs,
    ResetStudentPasswordOutput,
    RequestTeacherInputs,
    RequestTeacherOutput,
    GetTeacherRequestsOutput,
    DecideTeacherRequestsInputs,
    DecideTeacherRequestsOutput,
    AddClassStudentInputs,
    AddClassStudentOutput,
    CreateClassInputs,
    CreateClassOutput,
    GetLLMTranslationsInputs,
    ModerateGalleryInputs,
    ModerateInputs,
    ModerateProjectInputs,
    ReportInputs,
    GetClaimHoldersOutput,
    SetClaimsInputs,
    SetClaimsOutput,
    StartProxyInputs,
    StartProxyOutput,
} from 'shared-types';

import changeUsernameHandler from './changeUsername.js';
import syncChatParticipantsHandler from './syncChatParticipants.js';
import chatDeletedHandler from './chatDeleted.js';
import claimGalleryPathHandler from './claimGalleryPathCallable.js';
import releaseGalleryPathHandler from './releaseGalleryPathCallable.js';
import {
    repostHowTo as repostHowToHandler,
    unrepostHowTo as unrepostHowToHandler,
} from './repostHowTo.js';
import claimUsernameHandler from './claimUsernameCallable.js';
import findCreatorHandler from './findCreator.js';
import joinAccountHandler from './joinAccount.js';
import sendSigninLinkHandler from './sendSigninLink.js';
import switchToPasswordHandler from './switchToPassword.js';
import galleryPathAvailableHandler from './galleryPathAvailable.js';
import usernameAvailableHandler from './usernameAvailable.js';
import compactProjectUpdatesHandler from './compactProjectUpdates.js';
import addClassStudentHandler from './addClassStudent.js';
import createClassHandler from './createClass.js';
import resetStudentPasswordHandler from './resetStudentPassword.js';
import requestTeacherHandler from './requestTeacher.js';
import getTeacherRequestsHandler from './getTeacherRequests.js';
import decideTeacherRequestsHandler from './decideTeacherRequests.js';
import { CreateClassTimeoutSeconds } from './classCreation.js';
import moderateGalleryHandler from './moderateGallery.js';
import moderateHandler from './moderate.js';
import moderateProjectHandler from './moderateProject.js';
import reportHandler from './report.js';
import galleryEditedHandler from './galleryEdited.js';
import kitEditedHandler from './kitEdited.js';
import howToEditedHandler from './howToEdited.js';
import getCreatorsHandler from './getCreators.js';
import getClaimHoldersHandler from './getClaimHolders.js';
import setClaimsHandler from './setClaims.js';
import startProxyHandler from './startProxy.js';
import { noProxy } from './proxyGuard.js';
import getLLMTranslationsHandler from './getLLMTranslations.js';
import analyzeLocalizationHandler from './analyzeLocalization.js';
import getPagePreviewHandler from './getPagePreview.js';
import getSitemapHandler from './getSitemap.js';
import getPublicGalleriesHandler from './getPublicGalleries.js';
import getWebpageHandler from './getWebpage.js';
import { sendChatDigests, sendReviewDigests } from './emailDigests.js';
import postFeedbackHandler from './postFeedback.js';
import purgeArchivedProjectsHandler from './purgeArchivedProjects.js';
import refreshContributorsHandler from './refreshContributors.js';
import { isNonProdDeployment } from './prodOnly.js';
import { isAdminRequest } from './adminRequest.js';
import sweepReservationsHandler from './sweepReservations.js';
import { rebuildClaimIndex } from './claimIndex.js';
import { publishUsageStats } from './publishUsageStats.js';
import reviewAgesOfConsentHandler from './reviewAgesOfConsent.js';
import tidyStaleAssignmentsHandler, {
    tidyStaleAssignmentsRequest,
} from './tidyStaleAssignments.js';

export { submitLocalizationBundle } from './submitLocalization.js';
export { submitLocaleRequest } from './submitLocaleRequest.js';

initializeApp();

// Permit local testing and calls from our two domains.
const cors = {
    cors: [
        '/firebase\.com$/',
        '/127.0.0.1*/',
        'http://localhost:5173',
        'https://test.wordplay.dev',
        'https://wordplay.dev',
    ],
};

/**
 * App Check enforcement, off under the emulator (#1299).
 *
 * The suite has no App Check service, so an enforced callable would reject
 * every e2e and emulator request. The functions manifest is discovered during
 * the deploy build, where FUNCTIONS_EMULATOR is unset, so what actually deploys
 * is always enforced — the same shape as postFeedback's emulator skip.
 */
const appcheck = { enforceAppCheck: process.env.FUNCTIONS_EMULATOR !== 'true' };

/** The Resend key and the salt for the sign-in throttle's hashes (#628). Set
 *  with `firebase functions:secrets:set`, per project. */
const resendKey = defineSecret('RESEND_API_KEY');
const throttlePepper = defineSecret('THROTTLE_PEPPER');

/** App Check because it reads Auth for whoever asks, signed in or not; the
 *  client already attests before its first callable. */
export const getCreators = onCall<UserIdentifier[]>(
    { ...cors, ...appcheck },
    getCreatorsHandler,
);

/**
 * Create an account (#628). Enforced because minting accounts is what makes the
 * per-creator translation budget worth defeating (#1299), and because this is
 * the only place that can guarantee every account has a username.
 */
export const joinAccount = onCall<
    JoinAccountInputs,
    Promise<JoinAccountOutput>
>(
    { ...cors, ...appcheck, secrets: [resendKey, throttlePepper] },
    noProxy(joinAccountHandler),
);

/** Email a sign-in link (#628). Enforced and rate limited: it sends mail to an
 *  address the caller chooses, which is a spam cannon if left open. */
export const sendSigninLink = onCall<
    SendSigninLinkInputs,
    Promise<SendSigninLinkOutput>
>(
    { ...cors, ...appcheck, secrets: [resendKey, throttlePepper] },
    noProxy(sendSigninLinkHandler),
);

/** Whether usernames could be claimed (#628). Unauthenticated by necessity —
 *  you ask before you have an account — so enforcement is what keeps it from
 *  being a bulk oracle. */
export const usernameAvailable = onCall<
    UsernameAvailableInputs,
    Promise<UsernameAvailableOutput>
>({ ...cors, ...appcheck }, usernameAvailableHandler);

/** Record the signed-in creator's username (#628), before a change of sign-in
 *  method takes away the synthesized address it would otherwise be derived
 *  from. */
export const claimUsername = onCall<
    ClaimUsernameInputs,
    Promise<ClaimUsernameOutput>
>({ ...cors, ...appcheck }, noProxy(claimUsernameHandler));

/** Whether gallery vanity paths could be claimed (#180). Signed in, unlike
 *  usernameAvailable: you cannot be naming a gallery without an account, and
 *  the reservation index it reports on is otherwise unreadable. */
export const galleryPathAvailable = onCall<
    GalleryPathAvailableInputs,
    Promise<GalleryPathAvailableOutput>
>({ ...cors, ...appcheck }, galleryPathAvailableHandler);

/** Give a gallery a vanity path, change it, or clear it (#180). A callable
 *  because uniqueness is a reservation taken in the same transaction that
 *  writes the gallery's `path`, which no security rule could express. */
export const claimGalleryPath = onCall<
    ClaimGalleryPathInputs,
    Promise<ClaimGalleryPathOutput>
>({ ...cors, ...appcheck }, noProxy(claimGalleryPathHandler));

/** Give up one of a gallery's names for good (#180), deleting its reservation
 *  so anyone may claim it. Separate from claimGalleryPath because a null path
 *  there means "stop using this name" while still holding it. */
export const releaseGalleryPath = onCall<
    ReleaseGalleryPathInputs,
    Promise<ReleaseGalleryPathOutput>
>({ ...cors, ...appcheck }, noProxy(releaseGalleryPathHandler));

/** Share a published how-to into another gallery (#1065). A callable because
 *  who may read a repost is kept flat on the how-to where the rules can test it
 *  without looping, and only the server may write that. */
export const repostHowTo = onCall<
    RepostHowToInputs,
    Promise<RepostHowToOutput>
>({ ...cors, ...appcheck }, noProxy(repostHowToHandler));

/** Bring a chat's participants in step with its subject. A callable because
 *  the list decides who may read the conversation, and no client may write it. */
export const syncChatParticipants = onCall<
    SyncChatParticipantsInputs,
    Promise<SyncChatParticipantsOutput>
>({ ...cors, ...appcheck }, noProxy(syncChatParticipantsHandler));

/** Take a how-to back out of a gallery it was reposted into (#1065). */
export const unrepostHowTo = onCall<
    UnrepostHowToInputs,
    Promise<UnrepostHowToOutput>
>({ ...cors, ...appcheck }, noProxy(unrepostHowToHandler));

/** Move an account from an emailed link to a username and password (#628). The
 *  opposite direction stays on the client, where verifyBeforeUpdateEmail proves
 *  the creator owns the address they are moving to. */
export const switchToPassword = onCall<
    SwitchToPasswordInputs,
    Promise<SwitchToPasswordOutput>
>({ ...cors, ...appcheck }, noProxy(switchToPasswordHandler));

/** Change the signed-in creator's username. The old name stays reserved to them
 *  as an alias — it keeps resolving, their old login keeps working, and nobody
 *  else can ever take it, since re-issuing would re-point live references at a
 *  stranger. */
export const changeUsername = onCall<
    ChangeUsernameInputs,
    Promise<ChangeUsernameOutput>
>({ ...cors, ...appcheck }, noProxy(changeUsernameHandler));

/** Resolve an address or username to a uid (#628). The only place an address
 *  may be looked up, which is what lets getCreators stop returning them. */
export const findCreator = onCall<
    FindCreatorInputs,
    Promise<FindCreatorOutput>
>({ ...cors, ...appcheck }, findCreatorHandler);

/**
 * Everyone who holds a privilege, for the /admin page.
 *
 * Read from the index of holders. The raised timeout and memory are for the
 * one call that builds that index, on a project that has never had it.
 */
export const getClaimHolders = onCall<void, Promise<GetClaimHoldersOutput>>(
    { ...cors, ...appcheck, timeoutSeconds: 120, memory: '512MiB' },
    noProxy(getClaimHoldersHandler),
);

/** Give someone a privilege, or take one away. App Check enforced: this is the
 *  most consequential call the app can make. */
export const setClaims = onCall<SetClaimsInputs, Promise<SetClaimsOutput>>(
    { ...cors, ...appcheck },
    noProxy(setClaimsHandler),
);

/** Mint a read-only session as another creator, for debugging what they see
 *  (#1313). The single most dangerous call in the app — it is the one that can
 *  open anybody's account — so it is App Check enforced, administrator-only, and
 *  writes an audit record before it mints anything. */
export const startProxy = onCall<StartProxyInputs, Promise<StartProxyOutput>>(
    { ...cors, ...appcheck },
    noProxy(startProxyHandler),
);

/** The Anthropic API key, for the Claude-backed project translation. Set with
 *  `firebase functions:secrets:set ANTHROPIC_API_KEY` (and, for the emulator,
 *  in the gitignored functions/.env.local). */
const anthropicKey = defineSecret('ANTHROPIC_API_KEY');

/**
 * Translate a project's strings with Claude. The SDK reads ANTHROPIC_API_KEY
 * from the bound secret.
 *
 * `timeoutSeconds` is raised well above the 60s v2 default because a chunk of a
 * large project routinely runs longer than that, and the timeout — not the model
 * — was what made translating a big project look like it hung (#1276). The
 * client raises its own callable timeout to match.
 *
 * `maxInstances` is the global half of the abuse defence (#1073): the per-creator
 * daily budget in translationBudget.ts bounds what one account can spend, and
 * this bounds what everyone can spend at once. A single global Firestore counter
 * was considered and rejected — it would be a hot document that chat translation
 * would push past Firestore's per-document write ceiling, and it would turn one
 * abuser into a denial of service for every creator.
 */
export const getLLMTranslations = onCall<GetLLMTranslationsInputs>(
    {
        ...cors,
        ...appcheck,
        secrets: [anthropicKey],
        timeoutSeconds: 300,
        maxInstances: 10,
    },
    noProxy(getLLMTranslationsHandler),
);

/**
 * Analyze locale strings for reading level (#460) and glossary symbolization.
 * Used by the in-app localization workspace's "check reading level" action; the
 * same core also runs inside submitLocalization for PR review.
 */
export const analyzeLocalization = onCall<AnalyzeLocalizationInputs>(
    // Every call is an Opus request: the handler bounds what one account may
    // ask in a day, and this bounds what everyone may ask at once.
    { ...cors, ...appcheck, secrets: [anthropicKey], maxInstances: 5 },
    noProxy(analyzeLocalizationHandler),
);

/** Given a URL that should refer to an HTML document, sends a GET request to the URL to try to get the document's text. */
export const getWebpage = onRequest(
    // Open to signed-out visitors, who run projects that read a page, so what
    // bounds it is the handler's own limits and how many may run at once.
    { ...cors, maxInstances: 10, timeoutSeconds: 15 },
    getWebpageHandler,
);

/** Serves project/gallery URLs (hosting rewrite) as the SPA shell with injected title/og metadata for public docs (#1133). */
export const getPagePreview = onRequest(
    // One instance stays warm in production: this is on the page-load path of
    // every shared link, and a cold start there is a slow first paint.
    { ...cors, minInstances: isNonProdDeployment() ? 0 : 1 },
    getPagePreviewHandler,
);

/** Serves /sitemap.xml (hosting rewrite): static routes, examples, and public Firestore projects/galleries (#1133). */
export const getSitemap = onRequest(cors, getSitemapHandler);

/** Serves /galleries.json (hosting rewrite): the approved public galleries, kept
 *  by the CDN so a visit to the galleries page reads none of them. */
export const getPublicGalleries = onRequest(
    { ...cors, maxInstances: 5 },
    getPublicGalleriesHandler,
);

/** Every day, delete projects that were archived more than 30 days ago. */
export const purgeArchivedProjects = onSchedule(
    { schedule: 'every day 00:00', timeZone: 'UTC' },
    purgeArchivedProjectsHandler,
);

/**
 * Every hour, walk on through every project's live-editing update log, merging
 * settled updates into the project's `crdt` snapshot and deleting them. Keeps
 * `projects/{id}/updates` bounded, since every project open reads it whole.
 * See compactProjectUpdates.ts for the algorithm and updateSweep.ts for the walk.
 */
export const compactProjectUpdates = onSchedule(
    {
        schedule: 'every 1 hours',
        timeZone: 'UTC',
        memory: '512MiB',
        // The run stops itself at five minutes; this is the room to finish
        // the page it was on.
        timeoutSeconds: 540,
        maxInstances: 1,
    },
    async () => {
        await compactProjectUpdatesHandler();
    },
);

/**
 * Given a teacher user ID, credential information for several students, and
 * a name and description for a class, create a class and return it's ID
 */
/** #938: asking whoever is responsible to review something. */
export const report = onCall<ReportInputs>(
    { ...cors, ...appcheck, secrets: [resendKey] },
    noProxy(reportHandler),
);

/** #938: a decision by whoever is responsible, and its consequences. Supersedes
 *  moderateProject and moderateGallery, which stay one release as shims. */
export const moderate = onCall<ModerateInputs>(
    { ...cors, ...appcheck, secrets: [resendKey] },
    noProxy(moderateHandler),
);

/** #193: a moderator's decision about a project, and its consequences. */
export const moderateProject = onCall<ModerateProjectInputs>(
    { ...cors, ...appcheck, secrets: [resendKey] },
    noProxy(moderateProjectHandler),
);

/** #1311: a moderator's decision about whether a gallery may be listed. */
export const moderateGallery = onCall<ModerateGalleryInputs>(
    { ...cors, ...appcheck, secrets: [resendKey] },
    noProxy(moderateGalleryHandler),
);

/** #1347: App Check, like every other account-minting callable. This one mints
 *  up to fifty at a time and was the only one registered without it. */
export const createClass = onCall<
    CreateClassInputs,
    Promise<CreateClassOutput>
>(
    // A class is up to fifty accounts; the default minute cut slow ones off.
    { ...cors, ...appcheck, timeoutSeconds: CreateClassTimeoutSeconds },
    noProxy(createClassHandler),
);

/** One more student account in an existing password class. App Check, like
 *  every other account-minting callable. */
export const addClassStudent = onCall<
    AddClassStudentInputs,
    Promise<AddClassStudentOutput>
>({ ...cors, ...appcheck }, noProxy(addClassStudentHandler));

/** A teacher gives a student whose account they made a new password. App
 *  Check, since it changes who can sign in to an account. */
export const resetStudentPassword = onCall<
    ResetStudentPasswordInputs,
    Promise<ResetStudentPasswordOutput>
>({ ...cors, ...appcheck }, noProxy(resetStudentPasswordHandler));

/** Ask to teach. Mails whoever approves requests, so it declares the mail
 *  secret. */
export const requestTeacher = onCall<
    RequestTeacherInputs,
    Promise<RequestTeacherOutput>
>(
    { ...cors, ...appcheck, secrets: [resendKey] },
    noProxy(requestTeacherHandler),
);

/** The requests to teach that are waiting, for a superuser. */
export const getTeacherRequests = onCall<
    void,
    Promise<GetTeacherRequestsOutput>
>({ ...cors, ...appcheck }, noProxy(getTeacherRequestsHandler));

/** Approve or deny requests to teach. It gives a privilege and mails whoever
 *  was approved. */
export const decideTeacherRequests = onCall<
    DecideTeacherRequestsInputs,
    Promise<DecideTeacherRequestsOutput>
>(
    { ...cors, ...appcheck, secrets: [resendKey] },
    noProxy(decideTeacherRequestsHandler),
);

/** Fetches all GitHub contributors and opens a PR with the updated JSON every Friday at 2 am PT. */
export const refreshContributors = onSchedule(
    {
        schedule: '0 2 * * 5',
        timeZone: 'America/Los_Angeles',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    refreshContributorsHandler,
);

/**
 * Every day, nudge issue assignees who've been inactive for 21+ days, and
 * unassign anyone who still hasn't responded a week after being nudged. Set
 * DRY_RUN=true in the functions env to log intended actions without writing.
 */
export const tidyStaleAssignments = onSchedule(
    {
        schedule: '0 9 * * *',
        timeZone: 'America/Los_Angeles',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    tidyStaleAssignmentsHandler,
);

/**
 * Every day, tidy username reservations whose accounts are gone and holds that
 * were never completed (#628). A hold that outlives its account creation would
 * otherwise make that name unclaimable by anyone, forever.
 */
export const sweepReservations = onSchedule(
    { schedule: 'every day 01:00', timeZone: 'UTC' },
    async () => {
        await sweepReservationsHandler();
    },
);

/**
 * Every week, bring the index of privilege holders back in step with Auth,
 * which stays the truth. It repairs a claim set outside the app, a copy that
 * failed to write, and a holder whose account is gone.
 */
export const repairClaimIndex = onSchedule(
    {
        schedule: 'every monday 02:00',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    async () => {
        const { written, removed } = await rebuildClaimIndex();
        console.log(`Claim index: ${written} written, ${removed} removed`);
    },
);

/**
 * Once a day, publish how much Wordplay is used, for the donate page's cost
 * calculator. Counts only; it writes nothing outside its own project.
 */
export const refreshUsageStats = onSchedule(
    {
        schedule: 'every day 09:00',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    async () => {
        const stats = await publishUsageStats();
        console.log(
            `Usage stats: ${stats.accounts} accounts, ${stats.activeAccounts} active, ${stats.classes} classes`,
        );
    },
);

/**
 * Every 1 January, open an issue asking someone to re-read the age-of-consent
 * table (#628), listing the rows nobody has checked in a year and the ones whose
 * reading is contested. The table decides who may sign in with an email address
 * rather than a password, and it is law, which moves — Australia raised its
 * threshold and Brazil's Digital ECA landed while #628 was open. A stale row is
 * silent, so the reminder has to reach a person rather than a log.
 *
 * Deliberately not a test that fails on a date: that would go red for whichever
 * contributor pulls next, about something they didn't touch and can't fix.
 */
export const reviewAgesOfConsent = onSchedule(
    {
        schedule: '0 9 1 1 *',
        timeZone: 'America/Los_Angeles',
        timeoutSeconds: 120,
    },
    reviewAgesOfConsentHandler,
);

/**
 * Once a day, tell reviewers what is waiting for them.
 *
 * Daily rather than per event: a moderation wave would otherwise be forty
 * emails, and a platform moderator cannot be found per report at all — `mod` is
 * a custom claim, which no query reaches, so the list comes from one
 * `listUsers` sweep that only a daily job can afford.
 */
export const emailReviewDigests = onSchedule(
    {
        schedule: 'every day 16:00',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        secrets: [resendKey],
    },
    async () => {
        // Sends real mail to real addresses, so only prod may run it on a
        // schedule; `emailDigestsManual` stays open for deliberate testing.
        if (isNonProdDeployment()) return;
        await sendReviewDigests();
    },
);

/**
 * Every few hours, tell anyone who asked that conversations are waiting.
 *
 * There is deliberately no trigger on `chats/{id}`: the same document is
 * written by readers clearing their unread flag and by participant sync from
 * unrelated project edits, so a trigger would fire on far more than messages.
 */
export const emailChatDigests = onSchedule(
    {
        schedule: 'every 4 hours',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        secrets: [resendKey],
    },
    async () => {
        // Sends real mail to real addresses, so only prod may run it on a
        // schedule; `emailDigestsManual` stays open for deliberate testing.
        if (isNonProdDeployment()) return;
        await sendChatDigests();
    },
);

/**
 * Manual trigger for both digests, for testing. Pass `?dry=1` to count who
 * would be written to without writing to them or spending their cooldown — the
 * same affordance `tidyStaleAssignmentsManual` has, and the only way to
 * exercise a sweep whose whole effect is outbound mail. Asks for a superuser's
 * ID token, since a function's URL is public and this one sends mail.
 */
export const emailDigestsManual = onRequest(
    { ...cors, secrets: [resendKey] },
    async (request, response) => {
        if (!(await isAdminRequest(request, response))) return;
        const dry = request.query.dry === '1';
        const reviews = await sendReviewDigests(dry);
        const chats = await sendChatDigests(dry);
        response.json({ dry, reviews, chats });
    },
);

/**
 * Manual trigger for the stale-assignment tidy pass, for testing. Pass `?dry=1`
 * to force a dry run that logs and returns intended actions without writing.
 */
export const tidyStaleAssignmentsManual = onRequest(
    cors,
    tidyStaleAssignmentsRequest,
);

/** When new feedback is created, mail it to whoever reads hi@. Declares the
 *  Resend secret: without it `process.env.RESEND_API_KEY` is undefined at
 *  runtime, the send is swallowed, and the deploy is green while no mail ever
 *  arrives. `resendSecretDeclared.test.ts` holds every sender to this. */
export const postFeedback = onDocumentCreated(
    { document: 'feedback/{id}', secrets: [resendKey] },
    postFeedbackHandler,
);

/** When a conversation goes, so does its translation cache. Firestore leaves a
 *  subcollection behind when its parent is deleted, and the cache's rule reads
 *  that parent to decide who may touch it — so past this point no client can
 *  reach those documents at all. */
export const chatDeleted = onDocumentDeleted(
    'chats/{chat}',
    chatDeletedHandler,
);

export const galleryEdited = onDocumentWritten(
    'galleries/{id}',
    galleryEditedHandler,
);

/** Maintains a kit's search index and its listing decision, neither of which any
 *  client may write. See functions/src/kitEdited.ts. */
export const kitEdited = onDocumentWritten('kits/{id}', kitEditedHandler);

/** Maintains where a how-to's request to be listed in the guide stands, which no
 *  client may write. See functions/src/howToEdited.ts. */
export const howToEdited = onDocumentWritten(
    { document: 'howtos/{id}', secrets: [resendKey] },
    howToEditedHandler,
);
