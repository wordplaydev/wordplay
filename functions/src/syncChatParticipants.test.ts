import { describe, expect, it } from 'vitest';
import {
    galleryChatCorrections,
    mayAsk,
    projectChatParticipants,
    sameMembers,
} from './syncChatParticipants';

describe('projectChatParticipants', () => {
    const project = {
        owner: 'student',
        collaborators: ['friend'],
        commenters: ['tutor'],
        viewers: ['parent'],
    };

    it('is the owner, collaborators, commenters and the gallery’s curators', () => {
        expect(projectChatParticipants(project, ['teacher'])).toEqual([
            'friend',
            'student',
            'teacher',
            'tutor',
        ]);
    });

    it('leaves out viewers, who see the project and not the conversation', () => {
        expect(projectChatParticipants(project, [])).not.toContain('parent');
    });

    it('names each person once, and survives a document missing its lists', () => {
        expect(
            projectChatParticipants(
                { owner: 'student', collaborators: ['student'] },
                ['student'],
            ),
        ).toEqual(['student']);
        expect(projectChatParticipants({}, [])).toEqual([]);
    });
});

describe('mayAsk', () => {
    it('answers someone in the conversation, or who belongs in it', () => {
        expect(mayAsk('a', ['a'], [])).toBe(true);
        expect(mayAsk('a', [], ['a'])).toBe(true);
    });

    it('answers nobody else', () => {
        expect(mayAsk('stranger', ['a'], ['a', 'b'])).toBe(false);
    });
});

describe('sameMembers', () => {
    it('ignores order and repeats', () => {
        expect(sameMembers(['a', 'b'], ['b', 'a'])).toBe(true);
        expect(sameMembers(['a', 'a', 'b'], ['a', 'b'])).toBe(true);
        expect(sameMembers(['a'], ['a', 'b'])).toBe(false);
        expect(sameMembers(['a', 'c'], ['a', 'b'])).toBe(false);
    });
});

describe('galleryChatCorrections', () => {
    const project = {
        owner: 'student',
        collaborators: [],
        commenters: [],
        gallery: 'class',
    };
    const projects = new Map<string, Record<string, unknown> | undefined>([
        ['behind', project],
        ['current', project],
        ['left', { ...project, gallery: null }],
        ['howto', project],
    ]);
    const chats = [
        { id: 'behind', data: { participants: ['student', 'old-teacher'] } },
        { id: 'current', data: { participants: ['new-teacher', 'student'] } },
        { id: 'left', data: { participants: ['student', 'old-teacher'] } },
        { id: 'howto', data: { type: 'howto', participants: ['student'] } },
        { id: 'gone', data: undefined },
    ];

    it('corrects only a project’s conversation whose list is behind', () => {
        expect(
            galleryChatCorrections('class', ['new-teacher'], chats, projects),
        ).toEqual([{ id: 'behind', participants: ['new-teacher', 'student'] }]);
    });

    it('leaves a project that is no longer in the gallery to its makers', () => {
        expect(
            galleryChatCorrections(
                'class',
                ['new-teacher'],
                chats.filter((chat) => chat.id === 'left'),
                projects,
            ),
        ).toEqual([]);
    });
});
