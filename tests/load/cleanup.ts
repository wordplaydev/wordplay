/**
 * Remove everything a load run made on the test project: its accounts, their
 * names, projects, cards, chats, galleries and classes.
 *
 *   npx tsx tests/load/cleanup.ts <runId>
 *
 * The run's record lists every account, so nothing is found by scanning.
 */
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from './environment';
import { LoadRunsCollection } from './setupClass';

const runId = process.argv[2] ?? '';

async function main() {
    const db = getFirestore(adminApp());
    const record = await db.collection(LoadRunsCollection).doc(runId).get();
    if (!record.exists) throw new Error(`No load run ${runId}.`);
    const classes: unknown = record.get('classes');
    const uids = new Set<string>();
    const classIds = new Set<string>();
    if (typeof classes === 'object' && classes !== null)
        for (const entry of Object.values(classes)) {
            if (typeof entry?.classId === 'string') classIds.add(entry.classId);
            if (Array.isArray(entry?.uids))
                for (const uid of entry.uids)
                    if (typeof uid === 'string' && uid !== '') uids.add(uid);
        }

    let projects = 0;
    let galleries = 0;
    for (const uid of uids) {
        for (const project of (
            await db.collection('projects').where('owner', '==', uid).get()
        ).docs) {
            await db.recursiveDelete(project.ref);
            await db.recursiveDelete(db.collection('chats').doc(project.id));
            await db.collection('projectcards').doc(project.id).delete();
            projects++;
        }
        for (const gallery of (
            await db
                .collection('galleries')
                .where('curators', 'array-contains', uid)
                .get()
        ).docs) {
            await db.recursiveDelete(gallery.ref);
            galleries++;
        }
        const handle = await db.collection('handles').doc(uid).get();
        const folded = handle.get('folded');
        if (typeof folded === 'string')
            await db.collection('usernames').doc(folded).delete();
        for (const collection of [
            'handles',
            'names',
            'creators',
            'claimHolders',
            'chatReads',
            'usage',
            'strikes',
        ])
            await db.collection(collection).doc(uid).delete();
    }
    for (const classId of classIds)
        await db.collection('classes').doc(classId).delete();

    const accounts = [...uids];
    for (let start = 0; start < accounts.length; start += 1000)
        await getAuth(adminApp()).deleteUsers(
            accounts.slice(start, start + 1000),
        );
    await record.ref.delete();
    console.log(
        `Removed ${accounts.length} accounts, ${projects} projects, ${galleries} galleries and ${classIds.size} classes.`,
    );
}

await main();
