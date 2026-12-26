import { getFunctionsInstance } from '#db/firebase.ts';
import type {
    DecideTeacherRequestsInputs,
    DecideTeacherRequestsOutput,
    GetTeacherRequestsOutput,
} from 'shared-types';

/** The requests to teach that are waiting. A callable because each comes with
 *  the asker's address, which lives only in Auth. */
export async function getTeacherRequests(): Promise<GetTeacherRequestsOutput> {
    const functions = await getFunctionsInstance();
    if (functions === undefined)
        throw new Error('Cloud functions are unavailable.');
    const { httpsCallable } = await import('firebase/functions');
    const call = httpsCallable<void, GetTeacherRequestsOutput>(
        functions,
        'getTeacherRequests',
    );
    return (await call()).data;
}

/** Approve or deny some of them. */
export async function decideTeacherRequests(
    inputs: DecideTeacherRequestsInputs,
): Promise<DecideTeacherRequestsOutput> {
    const functions = await getFunctionsInstance();
    if (functions === undefined)
        throw new Error('Cloud functions are unavailable.');
    const { httpsCallable } = await import('firebase/functions');
    const call = httpsCallable<
        DecideTeacherRequestsInputs,
        DecideTeacherRequestsOutput
    >(functions, 'decideTeacherRequests');
    return (await call(inputs)).data;
}
