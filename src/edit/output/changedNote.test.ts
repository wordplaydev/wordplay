import Project from '#db/projects/Project.ts';
import getChangedMusic, { asStaged } from '#edit/output/changedNote.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import { must } from '#util/nullable.ts';
import { expect, test } from 'vitest';

const song = (notes: string, instrument = 'piano', tempo = 120) =>
    `tune: Track(${notes} instrument: Instrument.${instrument})\nMusic([tune Track([8])] tempo: ${tempo}beats/min key: 2semitones)`;

/** What an edit from one program to another sounds like, with the caret left
 *  just after the first place they differ (or where `at` first appears). */
function sound(before: string, after: string, at: string) {
    const make = (code: string) => {
        const source = new Source('test', code);
        return {
            source,
            project: Project.make(null, 'test', source, [], DefaultLocale),
        };
    };
    const now = make(after);
    const token = must(
        now.source.leaves().find((leaf) => leaf.toWordplay() === at),
        `a token written ${at}`,
    );
    return getChangedMusic(make(before), now, token);
}

test.each([
    ['a changed note', '[1 3 5]', '[1 4 5]', '4', [4]],
    ['an added note', '[1 3 5]', '[1 3 7 5]', '7', [7]],
    ['an added repeat', '[1 3 3]', '[1 3 3 3]', '3', [3]],
    ['a chord', '[1 {3 5}]', '[1 {3 6}]', '6', [3, 6]],
    ['a removed note', '[1 3 5]', '[1 5]', '5', undefined],
    ['a rest', '[1 3 5]', '[1 ø 5]', 'ø', undefined],
    ['two notes swapped', '[1 3 5]', '[3 1 5]', '3', undefined],
    ['nothing', '[1 3 5]', '[1 3 5]', '3', undefined],
])('%s', (_, before, after, at, degrees) => {
    const music = sound(song(before), song(after), at);
    expect(music?.tracks[0]?.notes[0]?.degrees).toEqual(degrees);
    if (music) {
        expect(music.tracks).toHaveLength(1);
        expect(music.tracks[0]?.notes).toHaveLength(1);
        // Once, in the key of the music that plays the track.
        expect(music.tracks[0]?.loop).toBe(false);
        expect(music.tracks[0]?.key).toBe(2);
    }
});

test('a changed instrument plays the first note of the track', () => {
    const music = sound(
        song('[ø 3 5]', 'piano'),
        song('[ø 3 5]', 'trumpet'),
        'trumpet',
    );
    expect(music?.tracks[0]?.instrument).toBe('trumpet');
    expect(music?.tracks[0]?.notes[0]?.degrees).toEqual([3]);
});

test('a changed tempo is silent', () => {
    expect(
        sound(song('[1 3]', 'piano', 120), song('[1 3]', 'piano', 90), '90'),
    ).toBeUndefined();
});

test('a track given with one input changed still plays in its music', () => {
    const band = (notes: string) =>
        `tune: Track(${notes})\nMusic([tune.volume: 50%] tempo: 90beats/min key: 3semitones)`;
    const music = sound(band('[1 3 5]'), band('[1 4 5]'), '4');
    expect(music?.tempo).toBe(90);
    expect(music?.tracks[0]?.key).toBe(3);
});

test('a track played from another source sounds as the stage plays it', () => {
    // How Band is written: the tracks are here, the music is in a function.
    const main = (notes: string) =>
        new Source(
            'start',
            `↓ band\nmelody: Track(${notes})\nbass: Track([1 1])\nband(melody bass)`,
        );
    const band = () =>
        new Source(
            'band',
            'ƒ(melody•Track bass•Track) Stage([Music([melody.volume: 45% bass.volume: 0%] tempo: 90beats/min key: 2semitones)])',
        );
    const make = (notes: string) => {
        const source = main(notes);
        return {
            source,
            project: Project.make(
                null,
                'test',
                source,
                [band()],
                DefaultLocale,
            ),
        };
    };
    const now = make('[1 4 5]');
    const at = must(
        now.source.leaves().find((leaf) => leaf.toWordplay() === '4'),
        'the changed note',
    );
    const track = (degrees: number[][], volume: number) => ({
        notes: degrees.map((d) => ({
            degrees: d,
            beats: 1,
            volume: 1,
            words: undefined,
        })),
        instrument: 'piano',
        scale: [0, 2, 4, 5, 7, 9, 11],
        key: 2,
        volume,
        pan: 0,
        loop: true,
        mash: false,
    });
    const staged = [
        {
            name: 'music',
            tempo: 90,
            volume: 1,
            key: 2,
            scale: [0, 2, 4, 5, 7, 9, 11],
            replay: false,
            pause: false,
            description: undefined,
            tracks: [track([[1], [3], [5]], 0.45), track([[1], [1]], 0)],
        },
    ];
    // Without the stage, the code can't say: the defaults.
    expect(getChangedMusic(make('[1 3 5]'), now, at)?.tempo).toBe(120);
    const music = getChangedMusic(make('[1 3 5]'), now, at, () => staged);
    expect(music?.tempo).toBe(90);
    expect(music?.tracks[0]?.key).toBe(2);
    expect(music?.tracks[0]?.volume).toBe(0.45);
    expect(music?.tracks[0]?.notes[0]?.degrees).toEqual([4]);

    // A part that is silent just now is heard as loud as the others.
    const written = must(music, 'the changed note');
    expect(
        asStaged(written, [track([[1], [1]], 1)], staged).tracks[0]?.volume,
    ).toBe(0.45);
});
