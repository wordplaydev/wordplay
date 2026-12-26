import { getFunctionsInstance } from '#db/firebase.ts';
import { isAttestationFailure } from '#db/firebaseErrorDetail.ts';
import type {
    ResetStudentPasswordInputs,
    ResetStudentPasswordOutput,
} from 'shared-types';

/**
 * Give a student a new password. The server allows it only for an account this
 * teacher made for the class.
 *
 * Apart from TeacherDatabase, which the galleries page reaches: only the class
 * page needs this.
 */
export async function resetStudentPassword(
    classid: string,
    uid: string,
    password: string,
): Promise<ResetStudentPasswordOutput> {
    const functions = await getFunctionsInstance();
    if (functions === undefined) return { error: 'failed' };
    const { httpsCallable } = await import('firebase/functions');
    const reset = httpsCallable<
        ResetStudentPasswordInputs,
        ResetStudentPasswordOutput
    >(functions, 'resetStudentPassword');
    try {
        return (await reset({ classid, uid, password })).data;
    } catch (error) {
        console.error(error);
        return { error: isAttestationFailure(error) ? 'unverified' : 'failed' };
    }
}
