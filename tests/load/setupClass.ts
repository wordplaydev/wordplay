/**
 * Make one class the way a teacher would: a teacher account with the teacher
 * claim, then `createClass` over HTTPS with the real App Check and sign-in
 * checks, so a 50-student class is the same call the form makes.
 */
import { getAppCheck } from 'firebase-admin/app-check';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
    adminApp,
    FunctionsOrigin,
    classAccounts,
    passwordFor,
    publicConfig,
    UsernameDomain,
} from './environment';

export type Account = { uid: string; username: string; password: string };

export type LoadClass = {
    teacher: Account;
    classId: string;
    students: Account[];
    /** How long createClass took, in milliseconds. */
    createMs: number;
};

/** Every document a run makes is listed here, so cleanup finds it without a scan. */
export const LoadRunsCollection = 'loadruns';

/** Sign in over the REST API and return an ID token. */
export async function idTokenFor(username: string, password: string) {
    const { apiKey } = publicConfig();
    const response = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: `${username}${UsernameDomain}`,
                password,
                returnSecureToken: true,
            }),
        },
    );
    const body: unknown = await response.json();
    if (
        typeof body !== 'object' ||
        body === null ||
        !('idToken' in body) ||
        typeof body.idToken !== 'string'
    )
        throw new Error(
            `Sign-in failed for ${username}: ${JSON.stringify(body)}`,
        );
    return body.idToken;
}

/** A teacher account, named and given the claim the way the admin page does. */
async function makeTeacher(username: string): Promise<Account> {
    const app = adminApp();
    const password = passwordFor(username);
    const user = await getAuth(app).createUser({
        email: `${username}${UsernameDomain}`,
        password,
    });
    await getAuth(app).setCustomUserClaims(user.uid, { teacher: true });
    const db = getFirestore(app);
    const batch = db.batch();
    batch.set(db.collection('usernames').doc(username), { uid: user.uid });
    batch.set(db.collection('handles').doc(user.uid), {
        v: 1,
        username,
        folded: username,
        claimed: Date.now(),
    });
    batch.set(
        db.collection('names').doc(user.uid),
        { username },
        { merge: true },
    );
    batch.set(db.collection('claimHolders').doc(user.uid), {
        claims: { teacher: true },
    });
    await batch.commit();
    return { uid: user.uid, username, password };
}

/** Make class `index` of run `runId`, with `size` students. */
export async function setupClass(
    runId: string,
    index: number,
    size: number,
): Promise<LoadClass> {
    const names = classAccounts(runId, index, size);
    const teacher = await makeTeacher(names.teacher);
    const students = names.students.map((username, n) => ({
        username,
        password: passwordFor(username),
        meta: [`student ${n}`],
    }));

    const { appId } = publicConfig();
    const appCheck = await getAppCheck(adminApp()).createToken(appId);
    const idToken = await idTokenFor(teacher.username, teacher.password);
    const started = Date.now();
    const response = await fetch(`${FunctionsOrigin}/createClass`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-Firebase-AppCheck': appCheck.token,
        },
        body: JSON.stringify({
            data: {
                teacher: teacher.uid,
                name: `Load ${runId} class ${index}`,
                description: 'Made by a load test; removed after it.',
                existing: [],
                students: students.map(({ username, password, meta }) => ({
                    username,
                    password,
                    meta,
                })),
                method: 'password',
                key: crypto.randomUUID(),
            },
        }),
    });
    const createMs = Date.now() - started;
    const body: unknown = await response.json();
    const result =
        typeof body === 'object' && body !== null && 'result' in body
            ? body.result
            : undefined;
    const classId =
        typeof result === 'object' && result !== null && 'classid' in result
            ? result.classid
            : undefined;
    if (typeof classId !== 'string')
        throw new Error(`createClass failed: ${JSON.stringify(body)}`);

    const record = await getFirestore(adminApp())
        .collection('classes')
        .doc(classId)
        .get();
    const info: unknown = record.get('info');
    const uids = new Map<string, string>();
    if (Array.isArray(info))
        for (const row of info)
            if (
                typeof row?.username === 'string' &&
                typeof row?.uid === 'string'
            )
                uids.set(row.username, row.uid);

    const made: LoadClass = {
        teacher,
        classId,
        createMs,
        students: students.map(({ username, password }) => ({
            uid: uids.get(username) ?? '',
            username,
            password,
        })),
    };
    await getFirestore(adminApp())
        .collection(LoadRunsCollection)
        .doc(runId)
        .set(
            {
                classes: {
                    [index]: {
                        classId,
                        size,
                        uids: [teacher.uid, ...made.students.map((s) => s.uid)],
                    },
                },
                started: Date.now(),
            },
            { merge: true },
        );
    return made;
}
