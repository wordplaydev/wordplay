import type { HandleClientError } from '@sveltejs/kit/hooks';
import { updated } from '$app/state';

/**
 * Keep an unexpected error's own message, so the error page can show it.
 * Kit otherwise reduces it to "Internal Error", and an error that reaches the
 * page (a throw outside every component boundary) is then known only by a
 * teacher's photo of a page that says nothing about what failed.
 */
export const handleError: HandleClientError = (caught) => {
    if (caught.kind !== 'unknown') return;
    console.error(caught.error);
    if (caught.error instanceof Error)
        return { message: `${caught.error.name}: ${caught.error.message}` };
};

/**
 * A deploy replaces every chunk, and Hosting serves only the current release,
 * so a part of the app this tab had not fetched yet is gone: a dialog or a
 * page opened after a deploy failed to load. Reload when that is why, which
 * the version check says. Offline it says no, and a reload there would leave
 * no page at all, so the failure is left to be reported as it was.
 */
if (typeof window !== 'undefined')
    window.addEventListener('vite:preloadError', () => {
        updated.check().then(
            (deployed) => {
                if (deployed) location.reload();
            },
            () => undefined,
        );
    });
