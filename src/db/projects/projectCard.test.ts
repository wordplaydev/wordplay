import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import { describe, expect, test } from 'vitest';

import { chunkWrites } from '#db/projects/chunkWrites.ts';
import { MAX_BATCH_LOOKUPS } from '#db/firestoreLimits.ts';
import Project from '#db/projects/Project.ts';
import { cardOf, ProjectCardFields } from '#db/projects/projectCard.ts';
import {
    cardWrite,
    planCardRepairs,
    PreviewCardHoldMs,
    sameCard,
    sentCard,
} from '#db/projects/cardLedger.ts';
import type { SerializedProject } from '#db/projects/ProjectSchemas.ts';

/**
 * A list of projects reads cards instead of projects, so a card has to say
 * what its project says, and a save has to carry one exactly when it would
 * say something new. Typing is most of what a save is and must write no card:
 * a card is delivered to everyone looking at the gallery it is in.
 */

const Glyph = {
    text: 'a',
    foreground: null,
    background: null,
    face: null,
    characterName: null,
};

function project(id = 'card-test', code = 'hi'): Project {
    return Project.make(
        id,
        'name',
        new Source('main', code),
        [],
        DefaultLocale,
        'owner',
        ['friend'],
    ).asPersisted();
}

function serialized(revise: (project: Project) => Project = (p) => p) {
    return revise(project()).serialize();
}

describe('cardOf', () => {
    test('copies every card field, and nothing of the code', () => {
        const source = serialized((p) =>
            p.withGallery('class').withPreview({ ...Glyph, mode: 'auto' }),
        );
        const card = cardOf(source);
        for (const field of ProjectCardFields)
            expect(card[field]).toEqual(source[field]);
        expect(card.timestamp).toBe(source.timestamp);
        expect(Object.keys(card).sort()).toEqual(
            ['v', 'timestamp', ...ProjectCardFields].sort(),
        );
    });

    test('leaves an unset preview out, since Firestore refuses undefined', () => {
        expect('preview' in cardOf(serialized())).toBe(false);
    });
});

describe('sameCard', () => {
    test('ignores when the card was derived and the order of its keys', () => {
        const card = cardOf(serialized());
        const stored = Object.fromEntries(
            Object.entries({ ...card, timestamp: 1 }).reverse(),
        );
        expect(sameCard(stored, card)).toBe(true);
    });

    test('is false for a card missing a field, or holding only some', () => {
        const card = cardOf(serialized());
        expect(sameCard({ gallery: null }, card)).toBe(false);
        expect(sameCard(undefined, card)).toBe(false);
        expect(sameCard({ ...card, name: 'other' }, card)).toBe(false);
    });
});

describe('cardWrite', () => {
    const base = serialized();
    const sent = sentCard(cardOf(base), 1000);

    test('sends a card the cloud has never been sent', () => {
        expect(cardWrite(undefined, cardOf(base), 1000)).toBe('send');
    });

    test('writes nothing when only the code changed', () => {
        const typed: SerializedProject = {
            ...project('card-test', 'hi there').serialize(),
            timestamp: base.timestamp + 5,
        };
        expect(cardWrite(sent, cardOf(typed), 2000)).toBe('none');
    });

    test('sends a rename, a gallery change and a change of who may see it', () => {
        for (const revise of [
            (p: Project) => p.withName('renamed'),
            (p: Project) => p.withGallery('class'),
            (p: Project) => p.withCollaborator('other'),
        ])
            expect(cardWrite(sent, cardOf(serialized(revise)), 2000)).toBe(
                'send',
            );
    });

    test('holds an automatic preview for a minute, then sends it', () => {
        const previewed = cardOf(
            serialized((p) => p.withPreview({ ...Glyph, mode: 'auto' })),
        );
        expect(cardWrite(sent, previewed, 1000 + PreviewCardHoldMs - 1)).toBe(
            'hold',
        );
        expect(cardWrite(sent, previewed, 1000 + PreviewCardHoldMs)).toBe(
            'send',
        );
    });

    test('sends a preview at once when its creator chose it, or with another change', () => {
        const manual = cardOf(
            serialized((p) => p.withPreview({ ...Glyph, mode: 'manual' })),
        );
        expect(cardWrite(sent, manual, 1001)).toBe('send');
        const both = cardOf(
            serialized((p) =>
                p.withName('renamed').withPreview({ ...Glyph, mode: 'auto' }),
            ),
        );
        expect(cardWrite(sent, both, 1001)).toBe('send');
    });
});

describe('planCardRepairs', () => {
    const one = { ...serialized(), id: 'one' };
    const two = { ...serialized(), id: 'two' };
    const three = { ...serialized(), id: 'three' };

    test('writes a missing or differing card and leaves an equal one', () => {
        const stored = new Map<string, unknown>([
            ['one', { ...cardOf(one), timestamp: 3 }],
            ['two', { ...cardOf(two), name: 'stale' }],
        ]);
        const plan = planCardRepairs([one, two, three], stored, 'owner');
        expect(plan.write.map((card) => card.id)).toEqual(['two', 'three']);
        expect([...plan.settled.keys()]).toEqual(['one']);
        expect(plan.remove).toEqual([]);
    });

    test('completes a card that holds only what a curator or the server wrote', () => {
        const stored = new Map<string, unknown>([['one', { gallery: null }]]);
        expect(
            planCardRepairs([one], stored, 'owner').write.map((c) => c.id),
        ).toEqual(['one']);
    });

    test('removes an owned card whose project is gone, and no one else’s', () => {
        const stored = new Map<string, unknown>([
            ['gone', cardOf({ ...one, id: 'gone' })],
            ['theirs', cardOf({ ...one, id: 'theirs', owner: 'someone' })],
            ['saving', cardOf({ ...one, id: 'saving' })],
        ]);
        const plan = planCardRepairs([], stored, 'owner', new Set(['saving']));
        expect(plan.remove).toEqual(['gone']);
    });
});

describe('chunkWrites', () => {
    test('bounds a batch by the documents its rules must read', () => {
        const entries = Array.from({ length: 20 }, (_, id) => ({
            id,
            bytes: 1,
            lookups: 1,
        }));
        const chunks = chunkWrites(entries);
        expect(chunks.map((chunk) => chunk.length)).toEqual([
            MAX_BATCH_LOOKUPS,
            MAX_BATCH_LOOKUPS,
            20 - 2 * MAX_BATCH_LOOKUPS,
        ]);
        // A save that carries no card costs the rules nothing extra.
        expect(
            chunkWrites(entries.map((entry) => ({ ...entry, lookups: 0 }))),
        ).toHaveLength(1);
    });
});
