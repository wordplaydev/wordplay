import type { AppPath } from '#util/appPath.ts';

/** The query param persisting the project's evaluation mode: edit, step, or play. */
export const PROJECT_PARAM_MODE = 'mode';

/** The values `mode` takes. */
export const PROJECT_MODE_EDIT = 'edit';
export const PROJECT_MODE_PLAY = 'play';

/** Where a scratch project was opened from, so it can offer a way back. Always
 *  a same-origin path; the project view checks that before rendering a link. */
export const PROJECT_PARAM_FROM = 'from';

/** Legacy params, still parsed so old links work; rewritten to the mode param on load. */
export const PROJECT_PARAM_PLAY = 'play';
export const PROJECT_PARAM_EDIT = 'edit';

/** Where a project is opened, playing fullscreen or for editing. By id, so a
 *  list that holds only a project's card can link to it. */
export function getProjectLink(id: string, fullscreen: boolean): AppPath {
    return `/project/${encodeURI(id)}?${PROJECT_PARAM_MODE}=${
        fullscreen ? PROJECT_MODE_PLAY : PROJECT_MODE_EDIT
    }`;
}
