import { DB, Locales } from '#db/Database.ts';
import Project from '#db/projects/Project.ts';
import getChangedMusic from '#edit/output/changedNote.ts';
import { toStage } from '#output/Output/Stage.ts';
import Evaluator from '#runtime/Evaluator.ts';
import UnicodeString from '#unicode/UnicodeString.ts';
import { must } from '#util/nullable.ts';
import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSerializedProject } from './examples';

/**
 * Band keeps its tracks in one source and its music in another, inside a
 * function, so nothing in the code says which music plays a track. A changed
 * note has to sound like the song anyway, which it learns from the stage.
 */
test.each([
    // The tune is playing, at 45%.
    ['[1 3 5 3 6 5 3 ø]', '[1 4 5 3 6 5 3 ø]', 'piano'],
    // The bass starts silent, and is still heard as loud as the others.
    ['[1 1 5 5 4 4 5 5]', '[1 2 5 5 4 4 5 5]', 'synthBass'],
])(
    'changing %s to %s in Band sounds like the song',
    async (was, now, instrument) => {
        const band = parseSerializedProject(
            readFileSync(path.join('static', 'examples', 'Band.wp'), 'utf8'),
            'Band',
        );
        const before = await Project.deserialize(Locales, band);
        const main = before.getMain();
        const code = main.getCode().toString();
        expect(code).toContain(was);
        const edited = main.withCode(code.replace(was, now));
        const after = before.withSource(main, edited);

        const evaluator = new Evaluator(
            before,
            DB,
            Locales.getLocales(),
            false,
        );
        const value = must(evaluator.getInitialValue(), 'a value');
        const staged =
            toStage(evaluator, value)
                ?.getMusic()
                .map((music) => music.toData()) ?? [];
        expect(staged).toHaveLength(1);

        const at = must(
            edited.leaves().find(
                (leaf) =>
                    edited.getTokenTextPosition(leaf) ===
                    // Counted in graphemes, as a source counts.
                    new UnicodeString(
                        code.slice(0, code.indexOf(was) + 3),
                    ).getLength(),
            ),
            'the changed note',
        );
        const music = must(
            getChangedMusic(
                { project: before, source: main },
                { project: after, source: edited },
                at,
                () => staged,
            ),
            'a note to sound',
        );
        expect(music.tempo).toBe(120);
        expect(music.tracks[0]?.instrument).toBe(instrument);
        expect(music.tracks[0]?.volume).toBeCloseTo(0.45);
    },
);
