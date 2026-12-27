/**
 * What anyone may know about an account: its username and the character its
 * owner chose. `names/{uid}` holds exactly that, readable by a visitor who is
 * not signed in, so naming a project's owner costs a document read where it
 * cost a function call and an App Check token.
 *
 * `handles/{uid}` cannot be that document: it also says when its owner is old
 * enough to be mailed and which teacher made the account. Imports nothing, so
 * the root test project can run it.
 */
export const PublicNamesCollection = 'names';

/** The longest character a name document may hold. */
export const MaxCharacterLength = 200;

export type PublicName = {
    /** Written by the server alone, wherever a handle is. */
    username: string;
    /** The owner's to change; null until they choose one. */
    character: string | null;
};

/** What the server writes when it knows only the username: the character is
 *  the owner's, so it is left as it is. */
export function namedAs(username: string): Pick<PublicName, 'username'> {
    return { username };
}

/** What the lookup writes for an account that had no document: everything it
 *  was about to answer with. */
export function publicNameOf(match: {
    name: string | null;
    username: string | null;
}): PublicName | undefined {
    if (match.username === null) return undefined;
    return {
        username: match.username,
        character:
            match.name !== null && match.name.length <= MaxCharacterLength
                ? match.name
                : null,
    };
}
