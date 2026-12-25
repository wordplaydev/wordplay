import { expect, test } from 'vitest';
import { unreadCount } from '../../../functions/src/chatUnread';
import { isUnread, latestMessageID, readMarkersOf } from './chatReads';

const first = { id: 'a', time: 1 };
const second = { id: 'b', time: 2 };

test('the latest message is by time, whatever order it is stored in', () => {
    expect(latestMessageID([first, second])).toBe('b');
    expect(latestMessageID([second, first])).toBe('b');
    // Two at the same instant: the later in the list, as a stable sort shows.
    expect(latestMessageID([first, { id: 'c', time: 1 }])).toBe('c');
    expect(latestMessageID([])).toBeUndefined();
});

test('the message the chat names is the latest when it is as new as any held', () => {
    const named = { id: 'n', time: 2 };
    // Kept as a document of its own, so this session may hold none of them.
    expect(latestMessageID([], named)).toBe('n');
    expect(latestMessageID([first], named)).toBe('n');
    expect(latestMessageID([first, second], named)).toBe('n');
    // An earlier release still appends to the list, which may then be newer.
    expect(latestMessageID([first, { id: 'c', time: 3 }], named)).toBe('c');
    expect(isUnread(true, [], 'n', named)).toBe(false);
    expect(isUnread(true, [], 'a', named)).toBe(true);
});

test('a conversation is unread until its latest message is the one read', () => {
    expect(isUnread(true, [first, second], undefined)).toBe(true);
    expect(isUnread(true, [first, second], 'a')).toBe(true);
    expect(isUnread(true, [first, second], 'b')).toBe(false);
});

test('each new message makes it unread again, so the answer keeps changing', () => {
    const third = { id: 'c', time: 3 };
    expect(isUnread(true, [first, second], 'b')).toBe(false);
    expect(isUnread(true, [first, second, third], 'b')).toBe(true);
    expect(isUnread(true, [first, second, third], 'c')).toBe(false);
});

test('one read before reading was kept apart stays read', () => {
    // Not on the chat's list, and no marker of any kind.
    expect(isUnread(false, [first, second], undefined)).toBe(false);
});

test('an empty conversation has nothing to read', () => {
    expect(isUnread(true, [], undefined)).toBe(false);
});

test('markers are read from the stored document and nothing else is', () => {
    expect([...readMarkersOf({ read: { chat: 'b', broken: 3 } })]).toEqual([
        ['chat', 'b'],
    ]);
    expect(readMarkersOf(undefined).size).toBe(0);
    expect(readMarkersOf({ read: 'no' }).size).toBe(0);
});

test('the digest counts as unread exactly what the app shows a badge for', () => {
    // functions/ keeps its own copy of the rule, since it cannot import src/.
    const named = { id: 'n', time: 2, creator: 'u' };
    const table: [
        (typeof first)[],
        string | undefined,
        typeof named | undefined,
    ][] = [
        [[first, second], undefined, undefined],
        [[first, second], 'a', undefined],
        [[first, second], 'b', undefined],
        [[second, first], 'b', undefined],
        [[first, { id: 'c', time: 1 }], 'a', undefined],
        [[], undefined, undefined],
        [[], undefined, named],
        [[], 'n', named],
        [[first], 'a', named],
        [[first, second], 'b', named],
        [[first, { id: 'c', time: 3 }], 'c', named],
        [[first, { id: 'c', time: 3 }], 'n', named],
    ];
    for (const [messages, marker, latest] of table)
        expect(
            unreadCount(
                [
                    {
                        id: 'c',
                        messages,
                        ...(latest === undefined ? {} : { latest }),
                    },
                ],
                { read: marker === undefined ? {} : { c: marker } },
            ),
        ).toBe(isUnread(true, messages, marker, latest) ? 1 : 0);
});
