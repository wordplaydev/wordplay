/**
 * Count the live-editing documents left behind under projects, before and
 * after the update-log sweep is deployed.
 *
 * Until editors published updates only to someone present, every keystroke of
 * every solo session wrote one to `projects/{id}/updates`, and nothing ever
 * removed a solo project's. `compactProjectUpdates` now walks them all, an hour
 * at a time; this says how many there are, so its progress can be read as a
 * number rather than guessed. It only reads, and a count is billed as one read
 * per thousand documents counted.
 *
 * Run it with a service key in the repo root, like claims.js:
 *   npx tsx scripts/count-live-editing-backlog.ts [dev|prod]
 *
 * Or against the emulator:
 *   firebase emulators:exec "npx tsx scripts/count-live-editing-backlog.ts emulator" \
 *     --project=demo-wordplay
 */
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'fs';

const project = process.argv[2];
if (project !== 'dev' && project !== 'prod' && project !== 'emulator') {
    console.log(
        'usage: npx tsx scripts/count-live-editing-backlog.ts [dev|prod|emulator]',
    );
    process.exit(1);
}

if (project === 'emulator') {
    if (process.env.FIRESTORE_EMULATOR_HOST === undefined) {
        console.log(
            'Run this inside `firebase emulators:exec` so the emulator hosts are set.',
        );
        process.exit(1);
    }
    initializeApp({ projectId: 'demo-wordplay' });
} else {
    const serviceKeyPath = `wordplay-${project}-service-key.json`;
    let serviceAccount: object;
    try {
        serviceAccount = JSON.parse(readFileSync(serviceKeyPath, 'utf8'));
    } catch (error) {
        console.log(`Couldn't read service key at ${serviceKeyPath}: ${error}`);
        process.exit(1);
    }
    initializeApp({ credential: cert(serviceAccount) });
}

const db = getFirestore();

for (const group of ['updates', 'presence']) {
    const count = await db.collectionGroup(group).count().get();
    console.log(`${group}: ${count.data().count}`);
}
const cursor = await db.doc('sweeps/projectUpdates').get();
console.log(
    cursor.exists
        ? `sweep position: ${JSON.stringify(cursor.data())}`
        : 'sweep position: not started',
);
