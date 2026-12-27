import { expect, test } from 'vitest';
import { MaxCharacterLength, namedAs, publicNameOf } from './publicName.js';

test('a username alone never carries a character, so a merge leaves the owner’s', () => {
    expect(namedAs('amy')).toEqual({ username: 'amy' });
});

test('an account is published as its username and character', () => {
    expect(publicNameOf({ name: '🐈', username: 'amy' })).toEqual({
        username: 'amy',
        character: '🐈',
    });
    expect(publicNameOf({ name: null, username: 'amy' })).toEqual({
        username: 'amy',
        character: null,
    });
});

test('an account with no username is not published, and an overlong character is left out', () => {
    expect(publicNameOf({ name: '🐈', username: null })).toBeUndefined();
    expect(
        publicNameOf({
            name: 'x'.repeat(MaxCharacterLength + 1),
            username: 'amy',
        })?.character,
    ).toBeNull();
});
