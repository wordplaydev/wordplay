import { PromisePool } from '@supercharge/promise-pool';
import { getFirestore } from 'firebase-admin/firestore';

const PurgeDayDelay = 30;
const MillisecondsPerDay = 24 * 60 * 60 * 1000;

/** Cap each scheduled run so a large backlog doesn't load every archived
 *  project into one invocation; successive ticks drain the rest. */
const PurgePerRun = 300;

export default async function purgeArchivedProjects(): Promise<void> {
    const db = getFirestore();
    const projectsRef = db.collection('projects');
    const purgeable = await projectsRef
        .where('archived', '==', true)
        .where(
            'timestamp',
            '<',
            Date.now() - PurgeDayDelay * MillisecondsPerDay,
        )
        .limit(PurgePerRun)
        .get();

    const projectIDs: string[] = [];
    purgeable.forEach((doc) => projectIDs.push(doc.id));

    // Don't delete all at once; we'll hit a request limit on large purges.
    await PromisePool.for(projectIDs)
        .withConcurrency(3)
        // Awaited, or the function can return, and be frozen, mid-delete.
        // Recursive, because deleting a document leaves its subcollections:
        // a purged project's update log and presence records stayed forever.
        .process((id) => db.recursiveDelete(projectsRef.doc(id)));
}
