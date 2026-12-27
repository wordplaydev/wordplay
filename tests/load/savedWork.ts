/**
 * Whether each student's last typed line reached the cloud: after an outage,
 * work that waited on the device must still arrive.
 *
 *   npx tsx tests/load/savedWork.ts <runId>
 */
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from './environment';
import { LoadRunsCollection } from './setupClass';

const runId = process.argv[2] ?? '';
const db = getFirestore(adminApp());
const reports = await db
    .collection(LoadRunsCollection)
    .doc(runId)
    .collection('reports')
    .get();
let saved = 0;
const missing: string[] = [];
for (const report of reports.docs) {
    const students: unknown = report.get('students');
    if (!Array.isArray(students)) continue;
    for (const student of students) {
        const id: unknown = student?.projectId;
        const bursts: unknown = student?.bursts;
        if (typeof id !== 'string' || typeof bursts !== 'number' || bursts < 1)
            continue;
        const project = await db.collection('projects').doc(id).get();
        // The driver types `line<n>:` for its nth burst, counting from 0.
        if (JSON.stringify(project.data() ?? {}).includes(`line${bursts - 1}:`))
            saved++;
        else missing.push(`${student.username} (line${bursts - 1})`);
    }
}
console.log(`${saved} students' last line saved; ${missing.length} missing.`);
for (const name of missing) console.log(`  missing: ${name}`);
