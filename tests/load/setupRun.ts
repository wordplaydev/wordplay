/**
 * Make every class of a load run, one after another, the way teachers arriving
 * on the same morning would, and report how long each `createClass` took.
 *
 *   npx tsx tests/load/setupRun.ts <runId> <classes> [students] [largest]
 *
 * With `largest`, one more class of that many students is made after the rest
 * and never driven: it is there to show the largest class a teacher can make.
 *
 * The browsers that drive each class are started separately (`driveClass.ts`),
 * so one class can be split across machines.
 */
import { setupClass } from './setupClass';

const [runId = '', classesText = '1', sizeText = '30', largestText = '0'] =
    process.argv.slice(2);
const classes = Number(classesText);
const size = Number(sizeText);
const largest = Number(largestText);

for (let index = 0; index < classes; index++) {
    const made = await setupClass(runId, index, size);
    console.log(`Class ${index}: ${size} accounts in ${made.createMs}ms.`);
}

if (largest > 0) {
    const made = await setupClass(runId, classes, largest);
    console.log(`Largest class: ${largest} accounts in ${made.createMs}ms.`);
}
