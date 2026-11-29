import { expect, test } from 'vitest';
import {
    branchFlags,
    prefixFor,
} from '#util/verify-locales/cli/interactive.ts';
import type { Status } from '#util/verify-locales/cli/status.ts';

test('a reworded paragraph narrows to its document, not an index', () => {
    expect(prefixFor('output.Phrase.doc.2')).toBe('output.Phrase.doc');
    expect(prefixFor('ui.project.label')).toBe('ui.project.label');
});

test('what a branch reworded becomes the flags that translate only it', () => {
    const status: Status = {
        branch: {
            branch: 'topic',
            base: 'abc',
            reworded: [
                {
                    file: 'ui.json',
                    id: 'ui.project.label',
                    previous: '',
                    current: '',
                },
                {
                    file: 'ui.json',
                    id: 'ui.project.label',
                    previous: '',
                    current: '',
                },
                {
                    file: 'en-US-tutorial.json',
                    id: 'acts.0',
                    previous: '',
                    current: '',
                },
                {
                    file: 'en-US-tutorial-quick.json',
                    id: 'acts.0',
                    previous: '',
                    current: '',
                },
            ],
            changed: [],
            staged: [],
        },
        englishAssemblyStale: false,
        locales: [],
    };
    expect(branchFlags(status)).toEqual([
        '+locale:ui.project.label',
        '+tutorial',
        '+quick',
    ]);
});
