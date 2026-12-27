import { firestore, getFunctionsInstance } from '#db/firebase.ts';
import { isAttestationFailure } from '#db/firebaseErrorDetail.ts';
import type {
    RequestTeacherInputs,
    RequestTeacherOutput,
    TeacherRequestStatus,
} from 'shared-types';

/** Where the server keeps requests to teach: one per account, readable only by
 *  that account and written only by the server. */
export const TeacherRequestsCollection = 'teacherRequests';

/** The most that may be written, mirrored from functions/src/teacherRequest.ts.
 *  teacherRequestSync.test.ts fails if the two drift. */
export const MaxTeacherRequestLength = 1000;

/** Ask to teach, saying where and whom. */
export async function requestTeacher(
    about: string,
): Promise<RequestTeacherOutput> {
    const functions = await getFunctionsInstance();
    if (functions === undefined) return { error: 'failed' };
    const { httpsCallable } = await import('firebase/functions');
    const ask = httpsCallable<RequestTeacherInputs, RequestTeacherOutput>(
        functions,
        'requestTeacher',
    );
    try {
        return (await ask({ about })).data;
    } catch (error) {
        console.error(error);
        return { error: isAttestationFailure(error) ? 'unverified' : 'failed' };
    }
}

/**
 * Watch this account's own request, so the page changes when it is decided.
 *
 * `status` is null when nothing was ever asked, and when the request can't be
 * read: either way the form is what to show.
 */
export async function watchTeacherRequest(
    uid: string,
    changed: (status: TeacherRequestStatus | null) => void,
): Promise<() => void> {
    if (firestore === undefined) {
        changed(null);
        return () => undefined;
    }
    const { doc, onSnapshot } = await import('firebase/firestore');
    return onSnapshot(
        doc(firestore, TeacherRequestsCollection, uid),
        (snapshot) => {
            const status: unknown = snapshot.get('status');
            changed(
                status === 'pending' ||
                    status === 'approved' ||
                    status === 'denied'
                    ? status
                    : null,
            );
        },
        () => changed(null),
    );
}
