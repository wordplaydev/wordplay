import { describe, expect, it } from 'vitest';
import {
    messageDocument,
    newestMessage,
    reconciled,
    reactionsByPerson,
} from './chatMessages';

describe('reactionsByPerson', () => {
    it('turns each emoji’s people into each person’s emoji', () => {
        expect(
            reactionsByPerson({ '👍': ['ana', 'ben'], '🎉': ['ana'] }),
        ).toEqual({ ana: ['👍', '🎉'], ben: ['👍'] });
    });

    it('makes nothing of what is not a map of lists', () => {
        expect(reactionsByPerson(undefined)).toEqual({});
        expect(reactionsByPerson({ '👍': 'ana' })).toEqual({});
    });
});

describe('messageDocument', () => {
    it('keeps a message as it was said, with its reactions by person', () => {
        expect(
            messageDocument({
                id: 'm1',
                time: 1,
                creator: 'ana',
                text: 'hi',
                replyTo: 'm0',
                reactions: { '👍': ['ben'] },
            }),
        ).toEqual({
            id: 'm1',
            time: 1,
            creator: 'ana',
            text: 'hi',
            replyTo: 'm0',
            reactions: { ben: ['👍'] },
        });
    });

    it('leaves reactions off a message nobody reacted to', () => {
        expect(
            messageDocument({ id: 'm1', time: 1, creator: 'ana', text: null }),
        ).toEqual({ id: 'm1', time: 1, creator: 'ana', text: null });
        expect(
            'reactions' in messageDocument({ id: 'm1', reactions: {} }),
        ).toBe(false);
    });
});

describe('newestMessage', () => {
    const array = [
        { id: 'late', time: 5 },
        { id: 'early', time: 1 },
    ];

    it('is the array’s newest by time, whatever order it is stored in', () => {
        expect(newestMessage(array, undefined)?.id).toBe('late');
    });

    it('is the one the chat names when that is as new', () => {
        expect(newestMessage(array, { id: 'own', time: 9 })?.id).toBe('own');
        expect(newestMessage([], { id: 'own', time: 9 })?.id).toBe('own');
    });

    it('is the array’s when a session on an earlier release spoke last', () => {
        expect(newestMessage(array, { id: 'own', time: 3 })?.id).toBe('late');
    });

    it('is nothing for a conversation nobody has spoken in', () => {
        expect(newestMessage([], undefined)).toBeUndefined();
        expect(newestMessage(undefined, 'nonsense')).toBeUndefined();
    });
});

describe('reconciled', () => {
    const base = { id: 'm1', creator: 'a', time: 1, text: 'hi' };

    it('asks for nothing when the copies agree', () => {
        expect(
            reconciled(
                { ...base, reactions: { '👍': ['b'] } },
                { ...base, reactions: { b: ['👍'] } },
            ),
        ).toBeUndefined();
        expect(reconciled(base, base)).toBeUndefined();
    });

    it('takes away words withdrawn in the array', () => {
        expect(reconciled({ ...base, text: null }, base)).toEqual({
            text: null,
        });
    });

    it('never gives back words withdrawn in the document', () => {
        expect(reconciled(base, { ...base, text: null })).toBeUndefined();
    });

    it('keeps a reaction made in either copy', () => {
        expect(
            reconciled(
                { ...base, reactions: { '👍': ['b', 'c'], '🎉': ['b'] } },
                { ...base, reactions: { b: ['👍'], d: ['❤️'] } },
            ),
        ).toEqual({
            reactions: { b: ['👍', '🎉'], c: ['👍'], d: ['❤️'] },
        });
    });
});
