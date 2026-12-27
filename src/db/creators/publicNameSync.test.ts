import { readFileSync } from 'fs';
import { expect, test } from 'vitest';
import { PublicNamesCollection as ServerCollection } from '../../../functions/src/publicName';
import { creatorFromName, PublicNamesCollection } from './CreatorDatabase';

test('the client reads the collection the server writes, and the rules name it', () => {
    expect(PublicNamesCollection).toBe(ServerCollection);
    expect(readFileSync('firestore.rules', 'utf8')).toContain(
        `match /${PublicNamesCollection}/{uid}`,
    );
});

test('a name document becomes a creator', () => {
    expect(creatorFromName('u', { username: 'amy', character: '🐈' })).toEqual({
        uid: 'u',
        username: 'amy',
        name: '🐈',
    });
    expect(creatorFromName('u', { username: 'amy', character: null })).toEqual({
        uid: 'u',
        username: 'amy',
        name: null,
    });
});

test('a document with no username is no answer, so the server is asked', () => {
    // An owner who chose a character before the server wrote their username.
    expect(creatorFromName('u', { character: '🐈' })).toBeUndefined();
    expect(creatorFromName('u', undefined)).toBeUndefined();
});
