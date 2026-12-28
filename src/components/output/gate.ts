import type { Flag } from '#db/projects/Moderation.ts';
import type { PermissionName } from '#input/permissions.ts';
import { Permission } from '#input/permissions.ts';
import type { LocaleTextAccessor } from '#locale/Locales.ts';
import type { MusicRisk } from '#output/MusicSafetyAnalysis.ts';
import type { PhotosensitivityRisk } from '#output/PhotosensitivityAnalysis.ts';

/**
 * The reasons the start gate blocks a project from playing on load, unified
 * across browser permissions, moderation warnings, photosensitivity warnings,
 * and music warnings. A {@link GateWarning} can be acknowledged (the viewer
 * clicks Start); a {@link GateBlock} cannot (the content stays blocked).
 */
export type GateWarning =
    | { kind: 'permission'; permission: PermissionName }
    // supported: false ⇒ this browser has no Web Bluetooth, so the project runs without a board.
    | { kind: 'microbit'; supported: boolean }
    // A program that uses a board is running without one; dropped ⇒ one was connected and went away.
    | { kind: 'microbit-missing'; dropped: boolean }
    // moderated: true ⇒ a moderator flagged it; false ⇒ not yet moderated.
    | { kind: 'moderation'; flag: Flag; moderated: boolean }
    | { kind: 'photosensitivity'; risk: PhotosensitivityRisk }
    | { kind: 'music'; risk: MusicRisk };

export type GateBlock = { kind: 'moderation'; flag: Flag };

/** The localized description shown for a single gate item. */
export function gateItemDescription(
    item: GateWarning | GateBlock,
): LocaleTextAccessor {
    switch (item.kind) {
        case 'permission':
            return (l) => l.ui.output.permission[item.permission];
        case 'microbit':
            return item.supported
                ? (l) => l.ui.output.microbit.connect
                : (l) => l.ui.output.microbit.unsupported;
        case 'microbit-missing':
            return item.dropped
                ? (l) => l.ui.output.microbit.dropped.explanation
                : (l) => l.ui.output.microbit.missing.explanation;
        case 'moderation':
            return (l) => l.moderation.flags[item.flag];
        case 'photosensitivity':
            return (l) => l.photosensitivity.categories[item.risk];
        case 'music':
            return (l) => l.musicsafety.categories[item.risk];
    }
}

/** A stable string key for a gate item, for keyed `{#each}` iteration. */
export function gateItemKey(item: GateWarning | GateBlock): string {
    switch (item.kind) {
        case 'permission':
            return `permission-${item.permission}`;
        case 'microbit':
            return 'microbit';
        case 'microbit-missing':
            return 'microbit-missing';
        case 'moderation':
            return `moderation-${item.flag}`;
        case 'photosensitivity':
            return `photosensitivity-${item.risk}`;
        case 'music':
            return `music-${item.risk}`;
    }
}

/** The emoji shown beside a gate item, by kind. */
export function gateItemEmoji(item: GateWarning | GateBlock): string {
    switch (item.kind) {
        case 'permission':
            return item.permission === Permission.Microphone ? '🎤' : '📷';
        case 'microbit':
        case 'microbit-missing':
            return '📶';
        case 'moderation':
            return '⚠️';
        case 'photosensitivity':
            return '⚡';
        case 'music':
            return '🔊';
    }
}
