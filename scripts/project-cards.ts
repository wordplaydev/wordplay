/**
 * Write the card of every project that lacks one or whose card says something
 * else, or with `--check` only count them.
 *
 * A project's card (`projectcards/{id}`) is what a list of projects reads in
 * place of the whole project. Clients write one with each save that changes
 * it, so the cards missing are those of projects not saved since cards
 * existed. Run this once before the release whose lists read cards, or its
 * galleries show nothing; run it with `--check` afterwards as the audit, where
 * a count that is not zero is a save path that forgot its card.
 *
 * It reads every project once (a read each) and writes only what differs.
 *
 * Run it with a service key in the repo root, like claims.js:
 *   npx tsx scripts/project-cards.ts [dev|prod] [--check]
 *
 * Or against the emulator:
 *   firebase emulators:exec "npx tsx scripts/project-cards.ts emulator --check" \
 *     --project=demo-wordplay
 */
import { cert, initializeApp } from 'firebase-admin/app';
import {
    FieldPath,
    getFirestore,
    type CollectionReference,
    type Query,
    type QueryDocumentSnapshot,
    type QuerySnapshot,
} from 'firebase-admin/firestore';
import { readFileSync } from 'fs';
import {
    cardOf,
    ProjectCardsCollection,
    type ProjectCard,
} from '#db/projects/projectCard.ts';
import { sameCard } from '#db/projects/cardLedger.ts';
import { describeSource } from '#db/projects/cardDescription.ts';
import Source from '#nodes/Source.ts';
import {
    SerializedProjectUnknownVersionSchema,
    upgradeProject,
} from '#db/projects/ProjectSchemas.ts';

const project = process.argv[2];
const check = process.argv.includes('--check');
if (project !== 'dev' && project !== 'prod' && project !== 'emulator') {
    console.log(
        'usage: npx tsx scripts/project-cards.ts [dev|prod|emulator] [--check]',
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
const projects = db.collection('projects');
const cards = db.collection(ProjectCardsCollection);

/** Projects read a page, and cards written a batch, at a time. */
const PageSize = 300;

/** Every document of a collection, a page at a time, by id. */
async function* pages(
    collection: CollectionReference,
): AsyncGenerator<QueryDocumentSnapshot[]> {
    let after: string | undefined = undefined;
    for (;;) {
        const ordered: Query = collection
            .orderBy(FieldPath.documentId())
            .limit(PageSize);
        const page: QuerySnapshot = await (
            after === undefined ? ordered : ordered.startAfter(after)
        ).get();
        if (page.empty) return;
        after = page.docs[page.docs.length - 1]?.id;
        yield page.docs;
    }
}

let seen = 0;
let missing = 0;
let differing = 0;
let written = 0;
const unreadable: string[] = [];

for await (const page of pages(projects)) {
    const stored = await db.getAll(...page.map((doc) => cards.doc(doc.id)));
    const existing = new Map(stored.map((card) => [card.id, card.data()]));

    const repairs: ProjectCard[] = [];
    for (const doc of page) {
        seen++;
        const parsed = SerializedProjectUnknownVersionSchema.safeParse(
            doc.data(),
        );
        if (!parsed.success) {
            unreadable.push(doc.id);
            continue;
        }
        // The document's own name is its id, whatever the data says.
        const upgraded = upgradeProject(parsed.data);
        const main = upgraded.sources[0];
        const card = cardOf(
            { ...upgraded, id: doc.id },
            main === undefined
                ? null
                : describeSource(new Source('main', main.code)),
        );
        const current = existing.get(doc.id);
        if (current === undefined) missing++;
        else if (!sameCard(current, card)) differing++;
        else continue;
        repairs.push(card);
    }

    if (!check && repairs.length > 0) {
        const batch = db.batch();
        for (const card of repairs) batch.set(cards.doc(card.id), card);
        await batch.commit();
        written += repairs.length;
    }
    console.log(
        `${seen} projects read, ${missing} without a card, ${differing} with a card that differs`,
    );
}

// A card whose project is gone shows a tile that opens nothing.
let orphaned = 0;
for await (const page of pages(cards)) {
    const owners = await db.getAll(...page.map((doc) => projects.doc(doc.id)));
    const gone = owners.filter((doc) => !doc.exists).map((doc) => doc.id);
    orphaned += gone.length;
    if (!check && gone.length > 0) {
        const batch = db.batch();
        for (const id of gone) batch.delete(cards.doc(id));
        await batch.commit();
    }
}

console.log(
    check
        ? `check only: ${missing} missing, ${differing} differing, ${orphaned} without a project`
        : `wrote ${written} cards, deleted ${orphaned} without a project`,
);
if (unreadable.length > 0)
    console.log(
        `${unreadable.length} projects could not be read as a project and have no card: ${unreadable.slice(0, 20).join(', ')}`,
    );
// The audit's answer: nothing to repair.
if (check && missing + differing + orphaned > 0) process.exit(2);
