/**
 * This script enables viewing and updating a user's claims.
 * so it's what we've got. Run it with `node claims.cjs`
 *
 * The ordinary way to grant a privilege is now the /admin page, which needs no
 * service key and leaves the same trail. This stays as the recovery path: a
 * project where nobody holds `admin` yet has no way in through the app, and
 * this is how the first superuser is made.
 *
 * The flag list below and `WritableClaims` in functions/src/setClaims.ts name
 * the same four privileges; setClaims.test.ts fails if they drift, since a
 * script that can set something the page cannot take back is a trap.
 */
import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'fs';

const flags = ['admin', 'mod', 'banned', 'teacher'];

// If there aren't any arguments, bail.
if (process.argv.length <= 2) {
    console.log('usage:');
    console.log(`node claims.js [email] [dev|prod] [+|-] [${flags.join('|')}]`);
    process.exit();
}

// Get the requested email and bail if none was provided.
const email = process.argv[2];
if (email === undefined) {
    console.log('No email provided.');
    process.exit();
}

// Get the project, either "dev" or "prod"
const project = process.argv[3];
if (project !== 'dev' && project !== 'prod') {
    console.log(
        `Expected 'dev' or 'prod' after email, but received ${project}`,
    );
    process.exit();
}

// Get the operation and bail if there wasn't one.
const operation = process.argv[4];
if (operation !== undefined && operation !== '+' && operation !== '-') {
    console.log('Expected an + or - operation');
    process.exit();
}

// Get the field
const privilege = process.argv[5];
if (privilege !== undefined && !flags.includes(privilege)) {
    console.log(`Expected one of ${flags.join(',')} after the operation`);
    process.exit();
}

console.log('Reading service key...');

const serviceKeyPath = `wordplay-${project}-service-key.json`;

// Log in with the secret service key generated in the Firebase service accounts console.
// readFileSync throws rather than returning undefined, so report the path on failure.
let serviceAccount;
try {
    serviceAccount = JSON.parse(readFileSync(serviceKeyPath, 'utf8'));
} catch (error) {
    console.log(`Couldn't read service key at ${serviceKeyPath}: ${error}`);
    process.exit();
}

console.log('Connecting to Firebase with key...');

// Initialize the SDK with the service account.
initializeApp({ credential: cert(serviceAccount) });

// Add the publisher claim to the email address.
getAuth()
    .getUserByEmail(email)
    .then((user) => {
        // Add incremental custom claim without overwriting existing claims.
        let currentCustomClaims = user.customClaims;

        // Reading? Just print.
        if (operation === undefined || privilege === undefined) {
            console.log(`${email}'s privileges are...`);
            console.log(currentCustomClaims);
        }
        // Otherwise, update.
        else {
            const claims = { ...(currentCustomClaims ?? {}) };
            claims[privilege] = operation === '+';
            // Add custom claims for additional privileges.
            getAuth()
                .setCustomUserClaims(user.uid, claims)
                // The app lists privilege holders from `claimHolders`, a copy
                // of each holder's claims, so keep it in step. The weekly
                // repairClaimIndex function would catch a miss.
                .then(() => {
                    const held = Object.fromEntries(
                        flags.map((flag) => [flag, claims[flag] === true]),
                    );
                    const copy = getFirestore()
                        .collection('claimHolders')
                        .doc(user.uid);
                    return Object.values(held).some((value) => value)
                        ? copy.set({ ...held, updated: Date.now() })
                        : copy.delete();
                })
                .then(() => {
                    console.log(
                        `Successfully ${
                            operation === '+' ? 'added' : 'removed'
                        } '${privilege}' privilege`,
                    );
                });
        }
    })
    .catch((error) => {
        console.log(error);
    });
