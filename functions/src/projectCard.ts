/**
 * A project's card is the little of it a list of projects shows, and the
 * fields that decide who may see it. A client writes one in the same batch as
 * its project; this is how the server keeps the two together when it changes
 * a project itself. Every server write to `projects` goes through here, held
 * by projectWritesConvention.test.ts, or a list would go on showing what a
 * moderator took down.
 */
import type { Firestore, WriteBatch } from 'firebase-admin/firestore';

import {
    ProjectCardFields,
    ProjectCardsCollection,
    ProjectsCollection,
    serverStamps,
} from './projectCardFields.js';

export { ProjectCardFields, ProjectCardsCollection, ProjectsCollection };

/** The part of a change to a project that its card also carries. */
export function cardPatch(
    change: Record<string, unknown>,
): Record<string, unknown> {
    const patch: Record<string, unknown> = {};
    for (const field of ProjectCardFields)
        if (field in change) patch[field] = change[field];
    return patch;
}

/**
 * Change a project and, where the change touches them, the same fields of its
 * card. Added to `batch` when one is given, committed together otherwise. The
 * card is merged by field, so a project that has no card yet gets a partial
 * one, which clients treat as missing and its owner's next visit completes.
 * The change is stamped from `current`, the project as the caller read it, or
 * from a read made here.
 */
export async function updateProjectAndCard(
    db: Firestore,
    id: string,
    change: Record<string, unknown>,
    batch?: WriteBatch,
    current?: Record<string, unknown>,
): Promise<void> {
    const writes = batch ?? db.batch();
    const project = db.collection(ProjectsCollection).doc(id);
    const data = current ?? (await project.get()).data();
    writes.update(project, {
        ...change,
        ...serverStamps(change, data, Date.now()),
    });
    const patch = cardPatch(change);
    const fields = Object.keys(patch);
    if (fields.length > 0)
        writes.set(db.collection(ProjectCardsCollection).doc(id), patch, {
            mergeFields: fields,
        });
    if (batch === undefined) await writes.commit();
}

/** Delete a project, everything under it, and its card. */
export async function deleteProjectAndCard(
    db: Firestore,
    id: string,
): Promise<void> {
    // Recursive, because deleting a document leaves its subcollections: a
    // purged project's update log and presence records stayed forever.
    await db.recursiveDelete(db.collection(ProjectsCollection).doc(id));
    await db.collection(ProjectCardsCollection).doc(id).delete();
}
