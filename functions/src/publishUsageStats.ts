import { applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { PublicUsageStats } from './shared/index.js';
import {
    monitoringQuery,
    PublicStatsDocument,
    StatsCollection,
    sumSeries,
    wasActive,
} from './usageStats.js';

const AuthPage = 1000;

/** What Firestore served in the window, or null when Monitoring can't be read (no role, or the emulator). */
async function firestoreUse(
    now: number,
): Promise<PublicUsageStats['firestore']> {
    const project =
        process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT;
    if (project === undefined || project.startsWith('demo-')) return null;
    try {
        const { access_token } = await applicationDefault().getAccessToken();
        const read = async (metric: string) => {
            const response = await fetch(
                `https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${monitoringQuery(metric, now)}`,
                { headers: { Authorization: `Bearer ${access_token}` } },
            );
            if (!response.ok) {
                console.warn(
                    `Monitoring refused ${metric}: ${response.status}`,
                );
                return undefined;
            }
            return sumSeries(await response.json());
        };
        const [reads, writes, deletes] = await Promise.all([
            read('read_count'),
            read('write_count'),
            read('delete_count'),
        ]);
        if (
            reads === undefined ||
            writes === undefined ||
            deletes === undefined
        )
            return null;
        return { reads, writes, deletes };
    } catch (error) {
        console.warn('Could not read Monitoring', error);
        return null;
    }
}

/**
 * Count accounts, active accounts, classes and their students, and Firestore's
 * use in the last 30 days, and write them to `stats/public`. Paging every account
 * is about 20 requests at 20,000, which a daily job can afford.
 */
export async function publishUsageStats(): Promise<PublicUsageStats> {
    const now = Date.now();
    let accounts = 0;
    let activeAccounts = 0;
    let page: string | undefined;
    do {
        const result = await getAuth().listUsers(AuthPage, page);
        for (const user of result.users) {
            accounts++;
            if (wasActive(user.metadata, now)) activeAccounts++;
        }
        page = result.pageToken;
    } while (page !== undefined);

    const db = getFirestore();
    // Only the roster is read, so a class costs one small read a day.
    const classes = await db.collection('classes').select('learners').get();
    let students = 0;
    for (const doc of classes.docs) {
        const learners: unknown = doc.get('learners');
        if (Array.isArray(learners)) students += learners.length;
    }

    const stats: PublicUsageStats = {
        accounts,
        activeAccounts,
        classes: classes.size,
        students,
        firestore: await firestoreUse(now),
        updated: now,
    };
    await db.collection(StatsCollection).doc(PublicStatsDocument).set(stats);
    return stats;
}
