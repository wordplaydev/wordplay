/**
 * Sounds the note an edit changed, once. Loaded only when an edit is made
 * inside a track, so a project with no music never carries a player for it.
 */

import type Project from '#db/projects/Project.ts';
import getChangedMusic from '#edit/output/changedNote.ts';
import type Node from '#nodes/Node.ts';
import type Source from '#nodes/Source.ts';
import samples from '#output/Music/InstrumentSamples.ts';
import audio from '#output/Music/MusicAudio.ts';
import { toStage } from '#output/Output/Stage.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import type MusicPlayer from '#output/Music/MusicPlayer.ts';
import {
    createPreviewPlayer,
    isPreviewing,
} from '#output/Music/previewPlayer.ts';
import { get } from 'svelte/store';

let player: MusicPlayer | undefined = undefined;

/** Sound what an edit changed, at the listener's chosen volume. */
export default function playChange(
    before: { project: Project; source: Source },
    after: { project: Project; source: Source },
    edited: Node,
    volume: number,
    /** The evaluator showing the project, for what its stage is playing. */
    evaluator: Evaluator,
): void {
    // Muted, or the music editor is already playing the change in place.
    if (volume === 0 || get(isPreviewing)) return;
    const music = getChangedMusic(before, after, edited, () => {
        const value = evaluator.getLatestSourceValue(
            evaluator.project.getMain(),
        );
        return (
            (value === undefined ? undefined : toStage(evaluator, value))
                ?.getMusic()
                .map((music) => music.toData()) ?? []
        );
    });
    if (music === undefined) return;
    // A newly chosen instrument may not have been fetched yet. The player
    // waits for it, so the note is late once rather than never.
    for (const track of music.tracks) samples.request(track.instrument);
    player ??= createPreviewPlayer();
    // The last change is cut off, so holding a key down is a run of notes
    // rather than a pile of them.
    player.silence();
    void audio.resume();
    player.update([{ ...music, volume: music.volume * volume }], true);
}
