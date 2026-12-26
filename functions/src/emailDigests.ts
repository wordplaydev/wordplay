import { fieldOf, isStringArray } from './shared/guards.js';
import { PromisePool } from '@supercharge/promise-pool';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { chatDigest, reviewDigest } from './email/messages/digest.js';
import { notifyByEmail } from './email/notify.js';
import { FeedbackTo } from './email/addresses.js';
import { renderEmail } from './email/layout.js';
import { teachersWaiting } from './email/messages/teacher.js';
import { sendEmails } from './email/send.js';
import { TeacherRequestsCollection } from './teacherRequest.js';
import { platformReviewers } from './claimIndex.js';
import { unreadCount } from './chatUnread.js';

/**
 * The two summaries that nothing else could send.
 *
 * Scheduled rather than triggered, for two different reasons.
 *
 * Chat has no server event at all: there is deliberately no trigger on
 * `chats/{id}`, because the same document is written by reactions, by
 * participant sync from unrelated project edits and, from a tab on an older
 * deploy, by readers clearing their unread flag, so a trigger would fire on
 * far more than messages.
 *
 * Review work has the opposite problem — it has several sources and no single
 * moment. A gallery, kit, or how-to entering the queue is written by a trigger
 * that tells nobody, and a platform moderator is not reachable per event at
 * all: `mod` is a custom claim, and claims cannot be queried. They are found
 * through `claimHolders`, the copy of each holder's claims that a query reaches.
 */

/** How long before someone can be summarized again. */
const CooldownMs = 20 * 60 * 60 * 1000;

/** Cap each run so a large backlog doesn't land in one invocation; successive
 *  ticks drain the rest, as `purgeArchivedProjects` does. */
const PerRun = 200;

/** Stop counting once there is plainly work; the number is a nudge, not a
 *  report, and a full count would read every pending document. */
const CountLimit = 25;

const UsageCollection = 'usage';

/**
 * Whether this creator may be summarized now, and the note that says they were.
 *
 * On `usage/{uid}` rather than `creators/{uid}`: this is server-authoritative
 * state, and the creator document is client-writable and overwritten wholesale
 * on every settings change, so a timestamp there would be both forgeable and
 * clobbered.
 */
async function offCooldown(
    db: Firestore,
    uid: string,
    kind: 'review' | 'chat',
    now: number,
    dry: boolean,
): Promise<boolean> {
    const ref = db.collection(UsageCollection).doc(uid);
    const last = (await ref.get()).get(`email.${kind}`);
    if (typeof last === 'number' && now - last < CooldownMs) return false;
    if (!dry) await ref.set({ email: { [kind]: now } }, { merge: true });
    return true;
}

/** How many things are waiting for this reviewer, up to `CountLimit`. */
async function reviewCount(
    db: Firestore,
    uid: string,
    platform: boolean,
): Promise<number> {
    // A platform moderator is told about listing decisions, everyone else
    // about the reports they were named on, so the two differ in one clause.
    const scope = db.collection('reports');
    const reports = await (
        platform
            ? scope.where('platform', '==', true)
            : scope.where('moderators', 'array-contains', uid)
    )
        .where('resolved', '==', false)
        .limit(CountLimit)
        .get();

    // Only a platform moderator can decide a listing, so only they are told
    // about one waiting.
    if (!platform) return reports.size;

    let count = reports.size;
    for (const collection of ['galleries', 'kits', 'howtos']) {
        if (count >= CountLimit) break;
        const pending = await db
            .collection(collection)
            .where('moderation', '==', 'pending')
            .limit(CountLimit - count)
            .get();
        count += pending.size;
    }
    return count;
}

/** Curators of any gallery, who review what their gallery holds. */
async function curators(db: Firestore): Promise<string[]> {
    const galleries = await db.collection('galleries').get();
    const uids = new Set<string>();
    for (const gallery of galleries.docs) {
        // A gallery whose curators field is missing or malformed contributes
        // nobody, rather than throwing on a value that is not iterable.
        const curating = fieldOf(gallery, 'curators');
        if (isStringArray(curating)) for (const uid of curating) uids.add(uid);
    }
    return [...uids];
}

export async function sendReviewDigests(dry = false): Promise<number> {
    const db = getFirestore();
    const now = Date.now();
    const moderators = new Set(await platformReviewers());
    const reviewers = [...new Set([...moderators, ...(await curators(db))])];

    // A reminder that fails must not cost the reviewers their summaries.
    await remindOfTeacherRequests(dry).catch((error) =>
        console.error('Could not remind of requests to teach', error),
    );

    let sent = 0;
    await PromisePool.for(reviewers.slice(0, PerRun))
        .withConcurrency(3)
        .process(async (uid) => {
            const count = await reviewCount(db, uid, moderators.has(uid));
            if (count === 0) return;
            if (!(await offCooldown(db, uid, 'review', now, dry))) return;
            if (dry) {
                sent += 1;
                return;
            }
            sent += await notifyByEmail([uid], 'reviews', (who) =>
                reviewDigest(count, who.locale),
            );
        });
    return sent;
}

/**
 * With the daily review summaries, tell whoever reads `hi@` how many requests
 * to teach are waiting.
 *
 * To that one mailbox and not to each superuser, as feedback is: a request is
 * also mailed there at once when the queue was empty.
 */
async function remindOfTeacherRequests(dry: boolean): Promise<void> {
    const waiting = await getFirestore()
        .collection(TeacherRequestsCollection)
        .where('status', '==', 'pending')
        .count()
        .get();
    const count = waiting.data().count;
    if (count === 0 || dry) return;
    const { subject, html, text } = renderEmail(teachersWaiting(count));
    await sendEmails([
        { to: FeedbackTo, subject, html, text, unsubscribe: undefined },
    ]);
}

export async function sendChatDigests(dry = false): Promise<number> {
    const db = getFirestore();
    const now = Date.now();

    // Iterate the people who asked, not the conversations: there is no index
    // for "any chat with anything unread", but `unread array-contains <uid>` is
    // one — and this group is off unless chosen, so the set is small.
    const asked = await db
        .collection('creators')
        .where('emailNotifications.activity', '==', true)
        .limit(PerRun)
        .get();

    let sent = 0;
    await PromisePool.for(asked.docs)
        .withConcurrency(3)
        .process(async (creator) => {
            const uid = creator.id;
            const unread = await db
                .collection('chats')
                .where('unread', 'array-contains', uid)
                .limit(CountLimit)
                .get();
            if (unread.empty) return;
            // `unread` only says someone else spoke last. Whether this person
            // has read it since is in their own document.
            const count = unreadCount(
                unread.docs.map((chat) => ({
                    id: chat.id,
                    messages: fieldOf(chat, 'messages'),
                    latest: fieldOf(chat, 'latest'),
                })),
                (await db.collection('chatReads').doc(uid).get()).data(),
            );
            if (count === 0) return;
            if (!(await offCooldown(db, uid, 'chat', now, dry))) return;
            if (dry) {
                sent += 1;
                return;
            }
            sent += await notifyByEmail([uid], 'activity', (who) =>
                chatDigest(count, who.locale),
            );
        });
    return sent;
}
