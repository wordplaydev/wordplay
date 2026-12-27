/**
 * Take the test project's Firestore away and give it back, for the outage
 * drill: every read and write is refused while it is away.
 *
 *   npx tsx tests/load/outage.ts deny       # prints the ruleset it replaced
 *   npx tsx tests/load/outage.ts restore <ruleset name>
 *
 * The restore releases the exact ruleset that was live before, by name, so
 * the drill cannot leave the test project on different rules than it found.
 */
import { getSecurityRules } from 'firebase-admin/security-rules';
import { adminApp } from './environment';

const [command = '', name = ''] = process.argv.slice(2);
const rules = getSecurityRules(adminApp());

if (command === 'deny') {
    const live = await rules.getFirestoreRuleset();
    const deny = await rules.createRuleset(
        rules.createRulesFileFromSource(
            'firestore.rules',
            `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} { allow read, write: if false; }
  }
}`,
        ),
    );
    await rules.releaseFirestoreRuleset(deny);
    console.log(`Denied. To restore: outage.ts restore ${live.name}`);
} else if (command === 'restore' && name !== '') {
    await rules.releaseFirestoreRuleset(name);
    console.log(`Restored ${name}.`);
} else throw new Error('usage: outage.ts deny | restore <ruleset name>');
