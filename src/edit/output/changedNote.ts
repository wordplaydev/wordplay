/**
 * What an edit to a song should sound like: the one note it changed, or the
 * first note of a track whose instrument it changed.
 *
 * A creator choosing notes by number can't tell how a number sounds by looking
 * at it, and playing the whole song to find out is several steps away. Anything
 * else an edit does (a tempo, a volume, several notes moved at once) has no one
 * note to show for it, so it is silent.
 */

import type Project from '#db/projects/Project.ts';
import readMusic, { musicsIn, readTrack } from '#edit/output/editableMusic.ts';
import Evaluate from '#nodes/Evaluate.ts';
import type Node from '#nodes/Node.ts';
import type Source from '#nodes/Source.ts';
import type {
    MusicData,
    NoteData,
    TrackData,
} from '#output/Music/musicData.ts';
import { Scales } from '#output/Music/scales.ts';
import { isDefined } from '#util/nullable.ts';

function sameNote(a: NoteData, b: NoteData) {
    return (
        a.beats === b.beats &&
        a.volume === b.volume &&
        a.degrees.length === b.degrees.length &&
        a.degrees.every((degree, index) => degree === b.degrees[index])
    );
}

/** The only note in `after` that isn't in `before`, if there is just one. */
function onlyChange(
    before: readonly NoteData[],
    after: readonly NoteData[],
): NoteData | undefined {
    const same = (a: NoteData | undefined, b: NoteData | undefined) =>
        a !== undefined && b !== undefined && sameNote(a, b);
    const shorter = Math.min(before.length, after.length);
    let start = 0;
    while (start < shorter && same(before[start], after[start])) start++;
    let end = 0;
    while (
        end < shorter - start &&
        same(before.at(-1 - end), after.at(-1 - end))
    )
        end++;
    return after.length - end - start === 1 ? after[start] : undefined;
}

/** The note to sound for a track that was `before` and is now `after`. */
export function changedNote(
    before: TrackData,
    after: TrackData,
): NoteData | undefined {
    const note =
        before.instrument === after.instrument
            ? onlyChange(before.notes, after.notes)
            : after.notes.find((note) => note.degrees.length > 0);
    return note !== undefined && note.degrees.length > 0 ? note : undefined;
}

/** The track a node of the program is in, if it is in one. */
function trackAround(
    node: Node,
    source: Source,
    project: Project,
): Evaluate | undefined {
    const context = project.getContext(source);
    return [node, ...source.root.getAncestors(node)].find(
        (ancestor): ancestor is Evaluate =>
            ancestor instanceof Evaluate &&
            ancestor.getFunction(context) === project.shares.output.Track,
    );
}

/**
 * Music holding only the note an edit changed, ready to play, or undefined if
 * the edit has nothing to sound.
 */
export default function getChangedMusic(
    before: { project: Project; source: Source },
    after: { project: Project; source: Source },
    /** Where the edit left the caret. */
    edited: Node,
    /** What the stage is playing, asked for only if the code can't say which
     *  music plays the track. */
    staged: () => readonly MusicData[] = () => [],
): MusicData | undefined {
    const track = trackAround(edited, after.source, after.project);
    if (track === undefined) return undefined;
    const old = before.source.root.resolvePath(
        after.source.root.getPath(track),
    );
    if (
        !(old instanceof Evaluate) ||
        old.getFunction(before.project.getContext(before.source)) !==
            before.project.shares.output.Track
    )
        return undefined;

    // Nothing to sound unless the track's notes or instrument changed, which
    // is known without finding the music: the key moves every note alike.
    if (
        changedNote(
            readTrack(before.project, old, Scales.major, 0).data,
            readTrack(after.project, track, Scales.major, 0).data,
        ) === undefined
    )
        return undefined;

    // A track takes its key and scale from the music that plays it.
    const music = musicsIn(after.project)
        .map((evaluate) => readMusic(after.project, evaluate))
        .filter(isDefined)
        .find((music) => music.tracks.some((t) => t.evaluate === track));
    const scale = music?.data.scale ?? Scales.major;
    const key = music?.data.key ?? 0;
    const now = readTrack(after.project, track, scale, key).data;
    const was = readTrack(before.project, old, scale, key).data;
    const note = changedNote(was, now);
    if (note === undefined) return undefined;
    const written = {
        name: 'change',
        tempo: music?.data.tempo ?? 120,
        volume: music?.data.volume ?? 1,
        key,
        scale,
        replay: false,
        pause: false,
        description: undefined,
        tracks: [{ ...now, notes: [note], loop: false }],
    };
    // A track handed to a function, or to another source, reaches its music
    // by a path the code alone doesn't show. The stage knows: it is playing
    // the track as it was, or already as it is.
    return music === undefined
        ? asStaged(written, [was, now], staged())
        : written;
}

/** Whether two tracks are the same instrument playing the same notes. */
function sameTrack(a: TrackData, b: TrackData) {
    return (
        a.instrument === b.instrument &&
        a.notes.length === b.notes.length &&
        a.notes.every((note, index) => {
            const other = b.notes[index];
            return other !== undefined && sameNote(note, other);
        })
    );
}

/**
 * A changed note as the stage would play it: at the tempo, key and loudness
 * of the music that is playing its track. A part that is silent just now is
 * heard at the loudness of the parts that aren't, since a creator changing a
 * muted part still needs to hear what they chose.
 */
export function asStaged(
    written: MusicData,
    tracks: readonly TrackData[],
    staged: readonly MusicData[],
): MusicData {
    for (const music of staged) {
        const playing = music.tracks.find((candidate) =>
            tracks.some((track) => sameTrack(candidate, track)),
        );
        if (playing === undefined) continue;
        const loudest = Math.max(...music.tracks.map((track) => track.volume));
        return {
            ...written,
            tempo: music.tempo,
            volume: music.volume,
            tracks: written.tracks.map((track) => ({
                ...track,
                key: playing.key,
                scale: playing.scale,
                pan: playing.pan,
                volume:
                    playing.volume > 0
                        ? playing.volume
                        : loudest > 0
                          ? loudest
                          : track.volume,
            })),
        };
    }
    return written;
}
