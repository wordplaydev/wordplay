import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import { describe, expect, test } from 'vitest';

import { chunkWrites } from '#db/projects/chunkWrites.ts';
import { MAX_BATCH_LOOKUPS } from '#db/firestoreLimits.ts';
import Project from '#db/projects/Project.ts';
import {
    accessTo,
    CardDescriptionLength,
    ProjectCardFields,
} from '#db/projects/projectCard.ts';
import { parseCard } from '#db/projects/ProjectCards.svelte.ts';
import {
    cardWrite,
    planCardRepairs,
    PreviewCardHoldMs,
    sameCard,
    sentCard,
} from '#db/projects/cardLedger.ts';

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

function card(revise: (project: Project) => Project = (p) => p) {
    return revise(project()).getCard();
}

describe('a project’s card', () => {
    test('copies every card field, and nothing of the code', () => {
        const source = project()
            .withGallery('class')
            .withPreview({ ...Glyph, mode: 'auto' });
        const derived: Record<string, unknown> = source.getCard();
        const stored: Record<string, unknown> = source.serialize();
        for (const field of ProjectCardFields)
            if (field !== 'description')
                expect(derived[field]).toEqual(stored[field]);
        expect(derived.timestamp).toBe(stored.timestamp);
        expect(Object.keys(derived).sort()).toEqual(
            ['v', 'timestamp', ...ProjectCardFields].sort(),
        );
    });

    test('leaves an unset preview out, since Firestore refuses undefined', () => {
        expect('preview' in card()).toBe(false);
    });

    test('describes the program by the opening prose of its documentation', () => {
        expect(card().description).toBeNull();
        const documented = project(
            'card-test',
            '¶A game about *cats*. It has two levels.\n\nMore.¶\n\n1',
        ).getCard();
        expect(documented.description).toBe(
            'A game about cats. It has two levels.',
        );
        const long = project(
            'card-test',
            `¶${'word '.repeat(200)}¶\n\n1`,
        ).getCard();
        expect(long.description).toHaveLength(CardDescriptionLength);
    });
});

describe('sameCard', () => {
    test('ignores when the card was derived and the order of its keys', () => {
        const derived = card();
        const stored = Object.fromEntries(
            Object.entries({ ...derived, timestamp: 1 }).reverse(),
        );
        expect(sameCard(stored, derived)).toBe(true);
    });

    test('is false for a card missing a field, or holding only some', () => {
        const derived = card();
        expect(sameCard({ gallery: null }, derived)).toBe(false);
        expect(sameCard(undefined, derived)).toBe(false);
        expect(sameCard({ ...derived, name: 'other' }, derived)).toBe(false);
        // A card written before cards carried a description is rewritten.
        const { description: _, ...before } = derived;
        expect(sameCard(before, derived)).toBe(false);
    });
});

describe('cardWrite', () => {
    const base = card();
    const sent = sentCard(base, 1000);

    test('sends a card the cloud has never been sent', () => {
        expect(cardWrite(undefined, base, 1000)).toBe('send');
    });

    test('writes nothing when only the code changed', () => {
        const typed = project('card-test', 'hi there').withNewTime().getCard();
        expect(cardWrite(sent, typed, 2000)).toBe('none');
    });

    test('sends a rename, a gallery change and a change of who may see it', () => {
        for (const revise of [
            (p: Project) => p.withName('renamed'),
            (p: Project) => p.withGallery('class'),
            (p: Project) => p.withCollaborator('other'),
        ])
            expect(cardWrite(sent, card(revise), 2000)).toBe('send');
    });

    test('holds an automatic preview or a description for a minute, then sends it', () => {
        for (const slow of [
            card((p) => p.withPreview({ ...Glyph, mode: 'auto' })),
            project('card-test', '¶About.¶\n\nhi').getCard(),
        ]) {
            expect(cardWrite(sent, slow, 1000 + PreviewCardHoldMs - 1)).toBe(
                'hold',
            );
            expect(cardWrite(sent, slow, 1000 + PreviewCardHoldMs)).toBe(
                'send',
            );
        }
    });

    test('sends a preview at once when its creator chose it, or with another change', () => {
        const manual = card((p) => p.withPreview({ ...Glyph, mode: 'manual' }));
        expect(cardWrite(sent, manual, 1001)).toBe('send');
        const both = card((p) =>
            p.withName('renamed').withPreview({ ...Glyph, mode: 'auto' }),
        );
        expect(cardWrite(sent, both, 1001)).toBe('send');
    });
});

describe('planCardRepairs', () => {
    const one = { ...card(), id: 'one' };
    const two = { ...card(), id: 'two' };
    const three = { ...card(), id: 'three' };

    test('writes a missing or differing card and leaves an equal one', () => {
        const stored = new Map<string, unknown>([
            ['one', { ...one, timestamp: 3 }],
            ['two', { ...two, name: 'stale' }],
        ]);
        const plan = planCardRepairs([one, two, three], stored, 'owner');
        expect(plan.write.map((c) => c.id)).toEqual(['two', 'three']);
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
            ['gone', { ...one, id: 'gone' }],
            ['theirs', { ...one, id: 'theirs', owner: 'someone' }],
            ['saving', { ...one, id: 'saving' }],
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

describe('reading a card', () => {
    test('takes a card as a project derives it', () => {
        const card = project().getCard();
        expect(parseCard(card)).toEqual(card);
    });

    test('takes a card written before cards had a description', () => {
        const { description: _, ...old } = project().getCard();
        expect(parseCard(old)?.description).toBeNull();
    });

    test('treats what a curator or the server merged into no card as missing', () => {
        expect(parseCard({ gallery: null })).toBeUndefined();
        expect(parseCard(undefined)).toBeUndefined();
    });

    test('asks for a gallery’s cards as the reader the rules will see', () => {
        expect(accessTo(['teacher'], 'teacher')).toBe('curator');
        expect(accessTo(['teacher'], 'student')).toBe('member');
        expect(accessTo(['teacher'], null)).toBe('visitor');
    });
});
