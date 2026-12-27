import type { UserIdentifier } from 'firebase-admin/auth';
import { z } from 'zod';
import type { User } from 'firebase/auth';
import type { Database } from '#db/Database.ts';
import { firestore, getFunctionsInstance } from '#db/firebase.ts';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import type { FindCreatorInputs, FindCreatorOutput } from 'shared-types';

export const CreatorCollection = 'creators';

/** `names/{uid}`: an account's username and character, readable by anyone, so
 *  naming someone costs a document read and not a function call and an App
 *  Check token. Mirrors `PublicNamesCollection` in functions/src/publicName.ts. */
export const PublicNamesCollection = 'names';

/** The creator a name document describes, or undefined when it is missing or
 *  has no username yet: the server writes that, and an owner who chose a
 *  character first leaves a document with only the character. */
export function creatorFromName(
    uid: string,
    data: unknown,
): z.infer<typeof CreatorSchema> | undefined {
    if (typeof data !== 'object' || data === null) return undefined;
    if (!('username' in data) || typeof data.username !== 'string')
        return undefined;
    return {
        uid,
        username: data.username,
        name:
            'character' in data && typeof data.character === 'string'
                ? data.character
                : null,
    };
}

/**
 * The type for the record returned by our cloud functions.
 *
 * Deliberately carries no email address (#628). It used to, and
 * `getUsername(false)` returned it verbatim — so an account with a real address
 * had it rendered on the nav chip, every project tile, chat, carets, and every
 * roster. `getCreators` still *sends* one for a release, because deploy.yml
 * ships functions and hosting together with no ordering guarantee; nothing
 * here reads it.
 */
const CreatorSchema = z.object({
    uid: z.string(),
    name: z.string().nullable(),
    username: z.string().nullable(),
});
type CreatorSchema = z.infer<typeof CreatorSchema>;

/** Tracks metadata about creators, which is primarily stored in Firebase Auth, but also Firestore, where non-auth data about users lives. */
export class Creator {
    /** This is the domain we append to work around the lack of Firebase support for raw usernames. */
    static CreatorUsernameEmailDomain = '@u.wordplay.dev';
    readonly data: CreatorSchema;
    constructor(data: CreatorSchema) {
        this.data = data;
    }

    /** The signed-in creator. `username` comes from their handle when they have
     *  one, and otherwise from their synthesized address — which is where a
     *  username lived before handles existed, and is why no account has to be
     *  migrated. */
    static from(user: User, username?: string) {
        return new Creator({
            uid: user.uid,
            name: user.displayName,
            username: username ?? Creator.getUsername(user.email ?? '') ?? null,
        });
    }

    static usernameEmail(username: string) {
        return `${username}${Creator.CreatorUsernameEmailDomain}`;
    }

    static isUsername(email: string) {
        return email.endsWith(Creator.CreatorUsernameEmailDomain);
    }

    /** The username inside a synthesized address, or undefined when the address
     *  is a real one. Undefined rather than the address itself: returning the
     *  address is exactly the bug #628 fixes. */
    static getUsername(email: string): string | undefined {
        return Creator.isUsername(email)
            ? email.replace(Creator.CreatorUsernameEmailDomain, '')
            : undefined;
    }

    getName() {
        return this.data.name;
    }

    /** What every surface shows. Never an email address: a creator who signs in
     *  with one is still shown their username, like everybody else. */
    getUsername(anonymous: boolean) {
        const username = this.data.username;
        if (username === null) return '—';
        return anonymous ? `${[...username].slice(0, 4).join('')}…` : username;
    }

    getUID() {
        return this.data.uid;
    }
}

export default class CreatorDatabase {
    /** The main database that manages this gallery database */
    readonly database: Database;

    /** Resolved creators, keyed by uid.
     *
     *  There used to be a second cache keyed by email, for looking someone up
     *  by address. That direction now goes through the `findCreator` callable,
     *  which answers a uid and nothing else — so an address can still be used
     *  to *find* someone, but can never be read back out. */
    private creatorsByUID = new Map<string, Creator>();

    /** Lookups that came back empty — remembered so we don't keep
     *  paying for round-trips on dead IDs across a session. The cost
     *  of a stale miss (a user who signed up after we looked them up)
     *  is much smaller than the cost of N callable invocations per
     *  page render for the same nonexistent name. */
    private unknownUIDs = new Set<string>();

    /** In-flight callable promises, keyed by uid. When several
     *  components render in the same tick — e.g. a grid of
     *  ProjectPreviews each calling getCreator(ownerUid) — they share
     *  one round-trip instead of each firing their own. Cleared once
     *  the request resolves. */
    private pendingByUID = new Map<string, Promise<void>>();

    /** The account whose public character this session has already checked. */
    private publishedFor: string | undefined = undefined;

    constructor(database: Database) {
        this.database = database;
    }

    static getUsernameEmail(username: string) {
        return Creator.usernameEmail(username);
    }

    async getCreators(uids: string[]): Promise<Creator[]> {
        // Classify every id: already cached / known to not exist /
        // currently being fetched by a sibling call / genuinely new.
        const waits: Promise<void>[] = [];
        const missing: string[] = [];
        for (const id of uids) {
            if (this.creatorsByUID.has(id) || this.unknownUIDs.has(id))
                continue;
            const inFlight = this.pendingByUID.get(id);
            if (inFlight) waits.push(inFlight);
            else missing.push(id);
        }

        // One request for the genuinely-new ids. Stash the shared promise
        // under each id in `pending` so any caller that lands while we're
        // still in flight piggy-backs on us.
        if (missing.length > 0) {
            const request = this.readNames(missing)
                .then(async (unnamed) => {
                    // Only an account with no name document is asked of the
                    // function, which leaves it one, so each is asked once.
                    const functions =
                        unnamed.length > 0
                            ? await getFunctionsInstance()
                            : undefined;
                    // Nobody to ask is not an answer about anyone.
                    if (functions === undefined) return undefined;
                    const { httpsCallable } =
                        await import('firebase/functions');
                    const getCreatorsFn = httpsCallable<
                        UserIdentifier[],
                        CreatorSchema[]
                    >(functions, 'getCreators');
                    // The callable answers at most this many at once, and a
                    // refused call names nobody, so a longer list is asked
                    // for in parts.
                    const parts: string[][] = [];
                    for (let start = 0; start < unnamed.length; start += 500)
                        parts.push(unnamed.slice(start, start + 500));
                    const answers = await Promise.all(
                        parts.map((part) =>
                            getCreatorsFn(part.map((uid) => ({ uid }))),
                        ),
                    );
                    return { data: answers.flatMap((answer) => answer.data) };
                })
                .then((res) => {
                    if (res === undefined) return;
                    // The callable's result is data from the network until
                    // it is checked; anything else counts as nobody found.
                    const parsed = z.array(CreatorSchema).safeParse(res.data);
                    const schemas = parsed.success ? parsed.data : [];
                    const found = new Set<string>();
                    for (const schema of schemas) {
                        this.creatorsByUID.set(
                            schema.uid,
                            new Creator({
                                uid: schema.uid,
                                name: schema.name,
                                username: schema.username ?? null,
                            }),
                        );
                        found.add(schema.uid);
                    }
                    // Mark anything we asked about and didn't get
                    // back as known-unknown so we don't ask again.
                    for (const id of missing)
                        if (!found.has(id) && !this.creatorsByUID.has(id))
                            this.unknownUIDs.add(id);
                })
                // A failed lookup leaves the ids uncached, so the next call retries; rejecting
                // instead reached every caller, and most await this without a catch.
                .catch((error: unknown) => console.error(error))
                .finally(() => {
                    for (const id of missing) this.pendingByUID.delete(id);
                });
            for (const id of missing) this.pendingByUID.set(id, request);
            waits.push(request);
        }

        if (waits.length > 0) await Promise.all(waits);

        // Read the resolved creators from the cache in input order.
        // The cache is the authoritative result store: anything that
        // resolved during our wait — whether from our own request or
        // a sibling's — is now in there.
        const out: Creator[] = [];
        for (const id of uids) {
            const creator = this.creatorsByUID.get(id);
            if (creator) out.push(creator);
        }
        return out;
    }

    /**
     * Read each account's name document, keep the ones found, and answer the
     * ids that had none. A read that fails counts as none, so the function is
     * asked, as it always was.
     */
    private async readNames(uids: string[]): Promise<string[]> {
        const db = firestore;
        if (db === undefined) return uids;
        const unnamed: string[] = [];
        await Promise.all(
            uids.map(async (uid) => {
                const creator = await getDoc(
                    doc(db, PublicNamesCollection, uid),
                )
                    .then((name) => creatorFromName(uid, name.data()))
                    .catch(() => undefined);
                if (creator === undefined) unnamed.push(uid);
                else this.creatorsByUID.set(uid, new Creator(creator));
            }),
        );
        return unnamed;
    }

    /**
     * Keep this account's public character in step with the one it chose.
     *
     * The character lives in Auth, which only its owner's session can change,
     * so the owner's session is what copies it out: when it is chosen, and once
     * a session in case it was chosen from a tab that did not.
     */
    async publishCharacter(user: User, chosen = false): Promise<void> {
        const db = firestore;
        if (db === undefined) return;
        // Once a session is enough unless the owner has just chosen one.
        if (!chosen && this.publishedFor === user.uid) return;
        this.publishedFor = user.uid;
        const own = doc(db, PublicNamesCollection, user.uid);
        const character = user.displayName ?? null;
        try {
            const published = (await getDoc(own)).data();
            if (published !== undefined && published.character === character)
                return;
            await setDoc(own, { character }, { merge: true });
            const creator = creatorFromName(user.uid, {
                ...published,
                character,
            });
            if (creator !== undefined)
                this.creatorsByUID.set(user.uid, new Creator(creator));
        } catch (error) {
            // Not worth a banner: the name shown to others is a session behind.
            console.error(error);
        }
    }

    async getCreatorsByUIDs(
        uids: string[],
    ): Promise<Record<string, Creator | null>> {
        // First get any missing creators.
        await this.getCreators(uids);

        // Then construct a mapping
        const map: Record<string, Creator | null> = {};
        for (const uid of uids) map[uid] = this.creatorsByUID.get(uid) ?? null;
        return map;
    }

    /**
     * Resolve an email address or a username to a uid, for adding someone to a
     * gallery, a class, or a project.
     *
     * Goes through the `findCreator` callable rather than looking the address
     * up here, because that callable requires a signed-in caller and returns a
     * uid alone. Looking someone up by address stays possible; reading an
     * address back does not.
     */
    async getUID(emailOrUsername: string): Promise<string | null> {
        const functions = await getFunctionsInstance();
        if (functions === undefined) return null;
        const { httpsCallable } = await import('firebase/functions');
        const find = httpsCallable<FindCreatorInputs, FindCreatorOutput>(
            functions,
            'findCreator',
        );
        try {
            const { data } = await find({ emailOrUsername });
            return data.uid;
        } catch (error) {
            console.error(error);
            return null;
        }
    }

    async getCreator(uid: string): Promise<Creator | null> {
        await this.getCreators([uid]);
        return this.creatorsByUID.get(uid) ?? null;
    }
}
