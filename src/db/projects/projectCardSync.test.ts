import { readdirSync, readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';

import {
    ProjectCardAccessFields,
    ProjectCardFields,
    ProjectCardsCollection,
} from '#db/projects/projectCard.ts';
import { Locales } from '#db/Database.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import Project from '#db/projects/Project.ts';
import { ProjectSchema } from '#db/projects/ProjectSchemas.ts';
import {
    ProjectCardFields as ServerFields,
    ProjectCardsCollection as ServerCollection,
    serverStamps,
} from '../../../functions/src/projectCardFields';

/**
 * A card is kept in step with its project in three places that cannot import
 * one another: the client that derives it, the server that patches it, and
 * the rules that refuse one that disagrees. These hold the three to one list,
 * and hold every writer of a project to also writing its card.
 */

describe('the card’s fields', () => {
    test('are the same list on the server', () => {
        expect([...ServerFields]).toEqual([...ProjectCardFields]);
        expect(ServerCollection).toBe(ProjectCardsCollection);
    });

    test('that decide who reads it are each held to the project by the rules', () => {
        const rules = readFileSync('firestore.rules', 'utf8');
        const start = rules.indexOf(`match /${ProjectCardsCollection}/{id}`);
        expect(start).toBeGreaterThan(-1);
        const block = rules.slice(start, rules.indexOf('match /', start + 1));
        const held = [
            ...block.matchAll(/agrees\(card, after\.data, '(\w+)'/g),
        ].map((match) => match[1]);
        expect(held.sort()).toEqual([...ProjectCardAccessFields].sort());
        // And every one of them is a field the project's read rule asks about.
        for (const field of ProjectCardAccessFields)
            if (field !== 'flags')
                expect(rules, field).toMatch(
                    new RegExp(`['"]${field}['"] in data`),
                );
    });
});

/** Server files that name the projects collection, and why each may. */
const ServerProjectFiles: Record<string, 'helper' | 'reads' | 'crdt'> = {
    // Defines the one way to write a project and its card together.
    'projectCard.ts': 'helper',
    'projectCardFields.ts': 'helper',
    // Writes through the helper.
    'moderate.ts': 'helper',
    'purgeArchivedProjects.ts': 'helper',
    // Writes only `crdt`, which no card carries.
    'compactProjectUpdates.ts': 'crdt',
    // Read projects and write none.
    'getPagePreview.ts': 'reads',
    'getSitemap.ts': 'reads',
    'galleryEdited.ts': 'reads',
    'updateSweep.ts': 'reads',
    'subject.ts': 'reads',
    'syncChatParticipants.ts': 'reads',
    // Names the collection only in describing a scheduled sweep.
    'index.ts': 'reads',
};

const NamesProjects =
    /collection\(\s*(?:'projects'|"projects"|ProjectsCollection|Projects)\s*\)|'projects'|"projects"|`projects\//;

describe('a server change to a project', () => {
    test('is kept by a device that holds the project, whatever its clock', async () => {
        // A moderator's decision arrived with no stamp, tied with the device's
        // own, and lost: the owner's next save made the project public again.
        const base = Project.make(
            'taken-down',
            'name',
            new Source('main', '1'),
            [],
            DefaultLocale,
        ).asPersisted();
        const held = base
            .asPublic(true)
            .bumpStampsFrom(base, 'device')
            .withNewTime();
        const stored = held.serialize();
        const change = { public: false };
        const carried = serverStamps(change, stored, 0);

        const lamport = stored.stamps.lamport + 1;
        expect(carried).toEqual({
            timestamp: stored.timestamp + 1,
            'stamps.lamport': lamport,
            'stamps.fields.public': { c: lamport, w: 'server' },
        });
        const cloud = ProjectSchema.parse({
            ...stored,
            ...change,
            timestamp: stored.timestamp + 1,
            stamps: {
                lamport,
                fields: {
                    ...stored.stamps.fields,
                    public: { c: lamport, w: 'server' },
                },
            },
        });
        // The change alone, as it used to be written, loses the tie.
        const unstamped = await Project.deserialize(Locales, {
            ...stored,
            ...change,
        });
        expect(held.mergeWith(unstamped, true).isPublic()).toBe(true);
        const arriving = await Project.deserialize(Locales, cloud);
        expect(held.mergeWith(arriving, true).isPublic()).toBe(false);
    });

    test('to a project from before stamps is only made later', () => {
        expect(serverStamps({ public: false }, { timestamp: 5 }, 9)).toEqual({
            timestamp: 9,
        });
        expect(serverStamps({ public: false }, undefined, 9)).toEqual({
            timestamp: 9,
        });
    });
});

describe('a server write to a project', () => {
    const directory = 'functions/src';
    const files = readdirSync(directory).filter(
        (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
    );

    test('comes only from a file listed with its reason', () => {
        const naming = files.filter((file) =>
            NamesProjects.test(readFileSync(`${directory}/${file}`, 'utf8')),
        );
        expect(naming.sort()).toEqual(Object.keys(ServerProjectFiles).sort());
    });

    test('goes through the helper that also writes its card', () => {
        for (const [file, why] of Object.entries(ServerProjectFiles)) {
            if (file.startsWith('projectCard')) continue;
            const source = readFileSync(`${directory}/${file}`, 'utf8');
            if (why === 'helper')
                expect(source, file).toMatch(/from '\.\/projectCard\.js'/);
            // A reader, or the one writer of a field no card has, never
            // updates, sets or deletes a project document by another route.
            else if (why === 'reads')
                expect(source, file).not.toMatch(
                    /collection\(\s*(?:'projects'|Projects)\s*\)\s*\.doc\([^)]*\)\s*\.(?:set|update|delete)\(/,
                );
        }
    });
});

describe('a client write to a project', () => {
    /** Files that write `projects/{id}`, each of which must also name the card. */
    const Writers = [
        'src/db/projects/ProjectsDatabase.svelte.ts',
        'src/db/galleries/GalleryDatabase.svelte.ts',
    ];
    const ProjectWrite =
        /(?:batch\.(?:set|update|delete)|setDoc|updateDoc|deleteDoc)\(\s*doc\(\s*\w+,\s*(?:ProjectsCollection|Domain\.Projects),/g;
    const CardWrite =
        /(?:batch\.(?:set|update|delete)|setDoc)\(\s*doc\(\s*\w+,\s*ProjectCardsCollection,/g;

    test.each(Writers)(
        '%s writes a card wherever it writes a project',
        (file) => {
            const source = readFileSync(file, 'utf8');
            const projects = source.match(ProjectWrite)?.length ?? 0;
            const cards = source.match(CardWrite)?.length ?? 0;
            expect(projects).toBeGreaterThan(0);
            // The per-project fallback writes the project alone and then its card
            // through sendCard, and sendCard also serves held cards and repairs,
            // so the counts need not be equal; a writer with fewer card writes
            // than project writes has forgotten one.
            expect(cards).toBeGreaterThanOrEqual(projects);
        },
    );

    test('happens nowhere else in the client', () => {
        const others: string[] = [];
        const walk = (directory: string) => {
            for (const entry of readdirSync(directory, {
                withFileTypes: true,
            })) {
                const path = `${directory}/${entry.name}`;
                if (entry.isDirectory()) walk(path);
                else if (
                    /\.(ts|svelte)$/.test(entry.name) &&
                    !entry.name.endsWith('.test.ts') &&
                    !Writers.includes(path) &&
                    readFileSync(path, 'utf8').match(ProjectWrite) !== null
                )
                    others.push(path);
            }
        };
        walk('src');
        expect(others).toEqual([]);
    });
});
