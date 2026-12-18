import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type Tutorial from './Tutorial';
import { TutorialModes } from './TutorialMode';
import { actTitlePath, dialogTextPath, sceneTitlePath } from './TutorialPath';
import {
    tutorialModeOf,
    tutorialProgressAt,
    tutorialTextAt,
} from './tutorialTextAt';

test.each(TutorialModes)(
    'every key in the %s tutorial leads back to where its text is shown',
    (mode) => {
        const suffix = mode === 'quick' ? '-quick' : '';
        const tutorial: Tutorial = JSON.parse(
            readFileSync(
                `static/locales/en-US/en-US-tutorial${suffix}.json`,
                'utf8',
            ),
        );
        for (const [a, act] of tutorial.acts.entries()) {
            const actKey = actTitlePath(mode, a);
            expect(tutorialModeOf(actKey)).toBe(mode);
            expect(tutorialTextAt(tutorial, actKey)).toBe(act.title);
            expect(tutorialProgressAt(tutorial, actKey)?.getAct()).toBe(act);
            for (const [s, scene] of act.scenes.entries()) {
                expect(
                    tutorialTextAt(tutorial, sceneTitlePath(mode, a, s)),
                ).toBe(scene.title);
                for (const [l, line] of scene.lines.entries()) {
                    if (!Array.isArray(line)) continue;
                    const key = dialogTextPath(mode, a, s, l);
                    const shown = tutorialProgressAt(
                        tutorial,
                        key,
                    )?.getDialogWithIndices();
                    expect(shown?.map(({ lineIndex }) => lineIndex)).toContain(
                        l,
                    );
                }
            }
        }
    },
);

test('other keys are not in a tutorial', () => {
    expect(tutorialModeOf('ui.page.learn.mode.label')).toBeUndefined();
    expect(tutorialModeOf('tutorial.acts.0')).toBeUndefined();
});
