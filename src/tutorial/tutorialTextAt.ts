import {
    DEFAULT_TUTORIAL_MODE,
    parseTutorialMode,
    type TutorialMode,
} from './TutorialMode';
import Progress from './Progress';
import { isDialog } from './Tutorial';
import type Tutorial from './Tutorial';
import { withoutAnnotations } from '#locale/withoutAnnotations.ts';

const TutorialKey =
    /^tutorial(?:-([a-z]+))?\.acts\.(\d+)(?:\.scenes\.(\d+)(?:\.lines\.(\d+))?)?\.(title|subtitle|dialog)$/;

/** Read a tutorial override key back into the place `TutorialPath.ts` built it from. */
function placeOf(key: string) {
    const match = TutorialKey.exec(key);
    if (match === null) return undefined;
    const [, mode, act, scene, line, field] = match;
    return {
        mode: parseTutorialMode(mode) ?? DEFAULT_TUTORIAL_MODE,
        act: Number(act),
        scene: scene === undefined ? undefined : Number(scene),
        line: line === undefined ? undefined : Number(line),
        field,
    };
}

/** Which tutorial a key is in, or undefined when it isn't a tutorial key. */
export function tutorialModeOf(key: string): TutorialMode | undefined {
    return placeOf(key)?.mode;
}

/** The official text a tutorial key names, without write status. */
export function tutorialTextAt(
    tutorial: Tutorial,
    key: string,
): string | undefined {
    const place = placeOf(key);
    if (place === undefined) return undefined;
    const act = tutorial.acts[place.act];
    const scene =
        place.scene === undefined ? undefined : act?.scenes[place.scene];
    if (place.field === 'dialog') {
        const line =
            place.line === undefined ? undefined : scene?.lines[place.line];
        if (!isDialog(line)) return undefined;
        const [, , ...paragraphs] = line;
        return withoutAnnotations(paragraphs.join('\n\n'));
    }
    const text =
        place.field === 'subtitle'
            ? scene?.subtitle
            : (place.scene === undefined ? act : scene)?.title;
    return text ? withoutAnnotations(text) : undefined;
}

/** The moment of the tutorial where a key's text is on screen. */
export function tutorialProgressAt(
    tutorial: Tutorial,
    key: string,
): Progress | undefined {
    const place = placeOf(key);
    if (place === undefined) return undefined;
    const { mode, act, scene, line } = place;
    // A scene's dialog follows its title screen, and then each pause.
    const pause =
        scene === undefined || line === undefined
            ? 0
            : 1 +
              (tutorial.acts[act]?.scenes[scene]?.lines
                  .slice(0, line)
                  .filter((each) => each === null).length ?? 0);
    return new Progress(
        tutorial,
        act + 1,
        scene === undefined ? 0 : scene + 1,
        pause,
        mode,
    );
}
