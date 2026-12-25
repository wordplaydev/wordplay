import { describe, expect, it } from 'vitest';
import { latestMessageID, unreadCount } from './chatUnread';

const first = { id: 'a', time: 1 };
const second = { id: 'b', time: 2 };

describe('unreadCount', () => {
    it('counts only conversations whose latest message is not the one read', () => {
        const chats = [
            { id: 'read', messages: [first, second] },
            { id: 'behind', messages: [first, second] },
            { id: 'never', messages: [first] },
            { id: 'empty', messages: [] },
        ];
        expect(unreadCount(chats, { read: { read: 'b', behind: 'a' } })).toBe(
            2,
        );
    });

    it('counts everything for someone with no document, or a malformed one', () => {
        const chats = [{ id: 'x', messages: [first] }];
        expect(unreadCount(chats, undefined)).toBe(1);
        expect(unreadCount(chats, { read: 'no' })).toBe(1);
    });

    it('finds the latest by time, not by stored order', () => {
        expect(latestMessageID([second, first])).toBe('b');
        expect(latestMessageID('not a list')).toBeUndefined();
    });
});
