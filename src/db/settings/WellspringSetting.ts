import {
    makeSidebarSetting,
    type SidebarState,
} from '#db/settings/SidebarSetting.ts';

/** Minimum sidebar width in CSS pixels — narrower than this and the code previews become unreadable. */
export const WELLSPRING_MIN_WIDTH = 150;
/** Maximum sidebar width — at this point it starts crowding the editor. */
export const WELLSPRING_MAX_WIDTH = 800;
/** Default width (~13em at the default browser font size). */
const DEFAULT_WIDTH = 210;

/**
 * Whether the blocks-mode Wellspring sidebar is shown and how wide it is, stored
 * together (see {@link SidebarState}). Until someone opens or closes it, see
 * {@link isWellspringShown}.
 */
export const WellspringSetting = makeSidebarSetting('wellspring', {
    shown: true,
    width: DEFAULT_WIDTH,
    minWidth: WELLSPRING_MIN_WIDTH,
    maxWidth: WELLSPRING_MAX_WIDTH,
});

/**
 * Whether the Wellspring is open. Someone's own choice wins. Until they make
 * one, it opens for a program with nothing in it but comments, where dragging
 * something in is the next step, and stays closed over code, which needs the room.
 */
export function isWellspringShown(state: SidebarState, blank: boolean) {
    return state.chosen ? state.shown : blank;
}

/** Whether a project was blank when it was opened, remembered by its id. */
export type OpenedBlank = { id: string; blank: boolean };

/**
 * A project is blank or not as it was *opened*: decided on every edit, the
 * Wellspring closed the moment the first block was dragged out of it.
 */
export function blankWhenOpened(
    opened: OpenedBlank | undefined,
    id: string,
    blank: () => boolean,
): OpenedBlank {
    return opened !== undefined && opened.id === id
        ? opened
        : { id, blank: blank() };
}
