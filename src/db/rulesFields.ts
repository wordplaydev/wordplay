/**
 * The field lists `firestore.rules` names, mirrored so a client can send exactly
 * what a rule admits. A refusal is decided on *values*, not on which keys a
 * write mentions, which is why sending a whole document fails only once some
 * field the client doesn't own has fallen behind the server's copy — and why
 * the fix is to send less rather than to send fresher.
 *
 * A leaf module so `rulesFieldsSync.test.ts` can compare these against the rules
 * without standing up Firebase.
 */

/**
 * The chat fields a participant may change (#1349). The chat update rule is an
 * allowlist, so a write carrying anything else is refused outright — and a whole
 * document carries `moderation`, which the report and moderate callables rewrite
 * out from under every participant, and `v`, which a pre-v3 document has not
 * reached. The refusal is silent: the message is not sent, and keeps not being
 * sent.
 *
 * `participants` is not among them: it decides who may read the conversation,
 * so the `syncChatParticipants` callable derives and writes it. Nor is the old
 * `messages` list, closed once every conversation moved to message documents.
 */
export const ChatWritableFields = ['unread'] as const;

/** Everything the chat update rule admits: the above, and `latest`, which is
 *  sent with a message kept as its own document and never with a whole chat. */
export const ChatUpdateFields = [...ChatWritableFields, 'latest'] as const;

/** What `latest` on a chat holds: the newest message's id, time and sender. */
export const ChatLatestFields = ['id', 'time', 'creator'] as const;

/**
 * The two changes a client may make to a message of its own document
 * (`chats/{id}/messages/{message}`): its author takes its words away, or
 * someone in the conversation changes their own reactions.
 */
export const ChatMessageFields = {
    Withdraw: ['text'],
    React: ['reactions'],
} as const;

/**
 * The gallery fields the server owns, which a client write must never carry
 * (#1348). `galleryServerFieldsUnchanged()` requires each to be absent or
 * identical to what is stored, and the `galleryEdited` trigger rebuilds `words`
 * on every change — so a whole-document write is denied the moment the trigger
 * has moved on.
 *
 * `galleryServerFieldsInitial()` states the same list on a create, where there
 * is nothing stored to compare against: every guard here was walkable around by
 * putting the value in the new document instead (#1352).
 *
 * The two how-to fields are derived, not decided: a curator asks by setting
 * `howToExpandedVisibility` and `howToExpandedGalleries`, which stay theirs, and
 * the trigger answers with the viewer lists.
 *
 * `path` and `pathAliases` are the vanity URL (#180), and they are here for the
 * reason `aliases` is on kits: uniqueness cannot be expressed as a rule, so it
 * lives in a reservation collection, and a client that could write these could
 * point a name someone else holds at its own gallery, take back a name it had
 * superseded, or drop a name while the reservation kept holding it. The
 * claimGalleryPath and releaseGalleryPath callables write both, each in the
 * transaction that takes or deletes the reservation.
 */
export const GalleryServerOwnedFields = [
    'moderation',
    'moderatedAt',
    'flags',
    'words',
    'howToViewers',
    'howToViewersFlat',
    'path',
    'pathAliases',
] as const;

/**
 * The kit fields the server owns (#8), which a client write must never carry.
 *
 * `kitServerFieldsUnchanged()` requires each to be absent or identical to what is stored,
 * and `kitServerFieldsInitial()` states the same list on a create, where there is nothing
 * stored to compare against. `moderation` and `moderatedAt` are the listing decision and
 * `words` the search index the `kitEdited` trigger rebuilds; `aliases` is the sharpest of
 * the four, since a borrow resolves `@name/kit` through aliases as well as through `name`,
 * so a client that could write its own would make its kit answer to someone else's.
 *
 */
export const KitServerOwnedFields = [
    'moderation',
    'moderatedAt',
    'flags',
    'words',
    'aliases',
    'listed',
    'listedVersion',
] as const;

/**
 * The how-to fields the server owns (#906), which a client write must never carry.
 *
 * `howToServerFieldsUnchanged()` requires each to be absent or identical to what is
 * stored, and `howToServerFieldsInitial()` states the same list on a create, where
 * there is nothing stored to compare against.
 *
 * `submittedToGuide` is deliberately NOT here: asking to be listed is the creator's,
 * and answering is the moderator's. That split is the whole design — and it is why
 * the field had to leave `social`, whose opening every gallery member holds.
 *
 * `reposts`, `repostReaders` and `repostedPublicly` (#1065) are who may read a
 * reposted how-to, which the read rule trusts without a `get()`; a client that
 * could write them could read itself into any how-to. The repostHowTo callable
 * and the galleryEdited trigger keep them.
 */
export const HowToServerOwnedFields = [
    'moderation',
    'moderatedAt',
    'flags',
    'reposts',
    'repostReaders',
    'repostedPublicly',
] as const;

/**
 * The field sets the how-to update rule admits on their own. Owners,
 * collaborators and curators may write anything; everyone else gets these two
 * openings, so a change of just those has to be *sent* as just those —
 * `withFields` bumping `v` is enough to be refused. This refusal lands on
 * readers, whose replay writes the how-to's gallery too, which they may not do.
 */
export const HowToFields = {
    Social: ['social'],
    Placement: ['xcoord', 'ycoord'],
    RepostPlacement: ['repostPlacements'],
} as const;

/**
 * How many galleries a how-to may be reposted into (#1065). Rules cannot loop,
 * so the placement rule checks each repost by index and states this many checks;
 * it also bounds `repostReaders`, which grows with every destination's members.
 * functions/src/repostHowTo.ts mirrors it, since values can't cross that boundary.
 */
export const MaxHowToReposts = 5;

export type HowToFieldSet = (typeof HowToFields)[keyof typeof HowToFields];

/**
 * The class fields the server owns (#1347), which a client write must never
 * carry. `affirmation` records that a teacher said their students were old
 * enough to hold the addresses their accounts were bound to — written only by
 * `createClass`, since an audit record its subject can rewrite is worth
 * nothing. Both guards state it, for the reason the kit's pair does (#1352).
 */
export const ClassServerOwnedFields = ['affirmation'] as const;
