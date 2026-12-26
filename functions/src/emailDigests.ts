import { fieldOf } from './shared/guards.js';
import { PromisePool } from '@supercharge/promise-pool';
import {
    FieldPath,
    getFirestore,
    type Firestore,
} from 'firebase-admin/firestore';
import { chatDigest, reviewDigest } from './email/messages/digest.js';
import { notifyByEmail } from './email/notify.js';
import { FeedbackTo } from './email/addresses.js';
import { renderEmail } from './email/layout.js';
import { teachersWaiting } from './email/messages/teacher.js';
import { sendEmails } from './email/send.js';
import { TeacherRequestsCollection } from './teacherRequest.js';
import { platformReviewers } from './claimIndex.js';
import { unreadCount } from './chatUnread.js';
import { namedOn, turn } from './digestRotation.js';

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

/** Cap each run so a large backlog doesn't land in one invocation. A run
 *  starts after the last person the one before reached, so everyone is. */
const PerRun = 200;

/** The most open reports one run reads to learn who is named on them. */
const ReportScan = 1000;

/** Where each summary's run left off. */
const Places = 'meta/digests';

async function placeOf(
    db: Firestore,
    kind: 'review' | 'chat',
): Promise<string | undefined> {
    const place = (await db.doc(Places).get()).get(kind);
    return typeof place === 'string' ? place : undefined;
}

/** Remember where a run stopped; `undefined` starts the next from the top. */
async function leaveOff(
    db: Firestore,
    kind: 'review' | 'chat',
    place: string | undefined,
): Promise<void> {
    await db.doc(Places).set({ [kind]: place ?? null }, { merge: true });
}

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

/** How many things are waiting for a platform moderator, up to `CountLimit`. */
async function platformCount(db: Firestore): Promise<number> {
    const reports = await db
        .collection('reports')
        .where('platform', '==', true)
        .where('resolved', '==', false)
        .limit(CountLimit)
        .get();

    // Only a platform moderator can decide a listing, so only they are told
    // about one waiting.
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

/** How many open reports name each of the people asked to look at one. */
async function reportsNaming(db: Firestore): Promise<Map<string, number>> {
    const open = await db
        .collection('reports')
        .where('resolved', '==', false)
        .orderBy('time')
        .limit(ReportScan)
        .select('moderators')
        .get();
    return namedOn(open.docs.map((report) => fieldOf(report, 'moderators')));
}

export async function sendReviewDigests(dry = false): Promise<number> {
    const db = getFirestore();
    const now = Date.now();
    // Everyone else is told about the reports they were named on, so the
    // reports say who they are: nobody is asked about who has nothing waiting.
    const named = await reportsNaming(db);
    const listings = await platformCount(db);
    const moderators = listings > 0 ? await platformReviewers() : [];
    const waiting = (uid: string) =>
        Math.min(
            CountLimit,
            (named.get(uid) ?? 0) + (moderators.includes(uid) ? listings : 0),
        );
    const { now: reviewers, next } = turn(
        [...named.keys(), ...moderators],
        await placeOf(db, 'review'),
        PerRun,
    );
    if (!dry) await leaveOff(db, 'review', next);

    // A reminder that fails must not cost the reviewers their summaries.
    await remindOfTeacherRequests(dry).catch((error) =>
        console.error('Could not remind of requests to teach', error),
    );

    let sent = 0;
    await PromisePool.for(reviewers)
        .withConcurrency(3)
        .process(async (uid) => {
            const count = waiting(uid);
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
    // By id from where the last run stopped, so a run is not always the same
    // first few; a short page means the end, and the next run starts over.
    const place = await placeOf(db, 'chat');
    const everyone = db
        .collection('creators')
        .where('emailNotifications.activity', '==', true)
        .orderBy(FieldPath.documentId());
    const asked = await (
        place === undefined ? everyone : everyone.startAfter(place)
    )
        .limit(PerRun)
        .get();
    if (!dry)
        await leaveOff(
            db,
            'chat',
            asked.size < PerRun ? undefined : asked.docs[asked.size - 1]?.id,
        );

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
