import { expect, test } from 'vitest';
import { reachFrom, staticImportsOf } from './importGraph';

/**
 * Guards what a page has to download.
 *
 * The language runtime — basis, evaluator, nodes, output — is ~2MB of
 * JavaScript that only the editor, guide, and tutorial need. It reaches every
 * other page through shared chrome, and one stray value import puts it back.
 * These tests pin the current reach so that work to shrink it shows up as a
 * tightened budget, and so an accidental re-entry fails here with the import
 * chain that caused it rather than as a mystery in a bundle report.
 *
 * When a budget below drops, tighten it in the same change.
 */

const Root = process.cwd();

/** Modules that carry the language runtime with them. */
const Runtime = {
    basis: 'src/basis/Basis.ts',
    evaluator: 'src/runtime/Evaluator.ts',
    stage: 'src/output/Output/Stage.ts',
    templates: 'src/concepts/Templates.ts',
    project: 'src/db/projects/Project.ts',
    commands: 'src/components/editor/commands/Commands.ts',
};

test('type-only imports are not edges, but value imports are', () => {
    expect(staticImportsOf("import type X from 'a';")).toEqual([]);
    expect(staticImportsOf("import { type X, type Y } from 'a';")).toEqual([]);
    expect(staticImportsOf("import X from 'a';")).toEqual(['a']);
    expect(staticImportsOf("import { type X, y } from 'a';")).toEqual(['a']);
    expect(staticImportsOf("import X, { type Y } from 'a';")).toEqual(['a']);
    expect(staticImportsOf("import 'a';")).toEqual(['a']);
    expect(staticImportsOf("export { x } from 'a';")).toEqual(['a']);
    // Deferred by design: a dynamic import is its own chunk.
    expect(staticImportsOf("const m = await import('a');")).toEqual([]);
    expect(staticImportsOf("// import X from 'a';")).toEqual([]);
});

test('the shortcut helpers stay free of the command table', () => {
    // Toggle and CommandButton render shortcuts on pages that have no editor;
    // importing Commands for them reaches Caret and Project.
    const reach = reachFrom(
        'src/components/editor/commands/shortcuts.ts',
        Root,
    );
    expect(Array.from(reach.files)).toEqual([
        'src/components/editor/commands/shortcuts.ts',
    ]);
});

test('resolving a color needs no basis', () => {
    // Character (reachable from the database) and Page both format LCH colors;
    // going through Color for it pulls the whole basis.
    const reach = reachFrom('src/output/Color/lch.ts', Root);
    expect(reach.files.has(Runtime.basis)).toBe(false);
});

/**
 * Current reach, in files and source bytes. These are budgets, not targets:
 * they may only go down. The `true` expectations record which runtime modules
 * are still reachable today — as each door closes, flip it to `false`.
 *
 * The one exception is a feature that genuinely adds code to chrome every page
 * already carries: the language chooser's request-form matching (#1256) added a
 * few KB to LocaleSearch, which the footer's chooser imports, the keyword
 * canonical-symbol fixes (#1296, #1298) added a few KB to the tokenizer/parser,
 * the stage zoom feedback (#1175) added a few strings to en-US.json, which
 * every page carries, the footer nav tabs (#836) added a few KB of CSS to
 * Link and Toggle, which every page renders, and the text case functions
 * (#1301) and the text slicing/searching functions added their documentation to
 * en-US.json, the richer landing page (#921) added its tour examples and
 * feature list there, which is why all five budgets moved by about 10KB at once,
 * and character path curves (#774) added their schema and rendering to
 * Character.ts, which the database reaches, plus the point editor's strings to
 * en-US.json. The complete unit conversions (#363) are the same: they replaced
 * 46 per-conversion sentences in en-US.json with one template and a list of 125
 * unit names, which is a net few hundred bytes — the ~200 conversions themselves
 * are in the basis, which chrome does not reach. Raise a budget only for that, never to accommodate the
 * language runtime leaking back in — the runtime-reachability test below is what
 * guards the 2MB this file exists for, and it must stay green whatever these
 * numbers say.
 *
 * A *file* budget may move by one for the same reason, and only for the same
 * reason: #1175 extracted OverflowToolbar's fit policy into its own module so it
 * could be tested without a layout engine, #836 did the same for Link's
 * active/section logic, and #1301 did the same for the one rule deciding what
 * locale a case conversion uses. Each is one small file already inside chrome
 * that imports nothing — not a new subgraph. Any larger jump in a file
 * count is a door opening, and the chain that opened it is what the failure
 * message is for.
 *
 * The landing page's +4 (#921) is the one larger move, and it is the same kind:
 * the page gained a stage, its drifting cast, a feature-list block, and the
 * one-line module holding the cast's glyphs, while giving up the old full-page
 * Background. Each imports only what the page already had. The 2MB of runtime
 * the new stage can show is *not* in that number, and must never be: it lives
 * behind the dynamic import guarded by the test below.
 *
 * The landing page's later +0.01MB is StageCast holding its cast back until the
 * page has settled: two more stores read from Database, which the page already
 * reached, and the frame watcher deciding when to start. No new file, and no
 * new subgraph.
 *
 * The three page budgets' later +0.01MB is the adjustable brush and eraser
 * (#898): the brush geometry went into characters/paths.ts, which the character
 * pages reach, and its slider's labels into en-US.json, which every page
 * carries. No new file and no new subgraph — the same kind of move as the
 * entries above.
 *
 * The layout's and Page's +0.01MB is the symbol tool (#924): the glyph shape's
 * schema and rendering went into Character.ts, which the database reaches, and
 * the tool's font, weight and insertion labels into en-US.json. This is the
 * same move #774 made for character path curves, for the same feature. Image
 * import becoming a mode of its own rather than a command added one more label,
 * tip and instruction to the same file, which is the last +0.01MB here.
 *
 * Every page's +2 files is the two settings modules folders needed (#831):
 * ProjectFoldersSetting and ProjectSortSetting, reached through
 * SettingsDatabase like every other setting. Both are leaves — a type, a
 * validator, and a Setting — so they add no subgraph, only themselves.
 *
 * The last +1 file is linkHref.ts, the one place that turns a URL token in
 * markup into an href — an email's `mailto:`, the schemeless internal-path
 * convention, and the scheme allowlist. Every page reaches markup, so every
 * page reaches it; it imports nothing but a regex from the tokenizer.
 *
 * The +1 file on every entry is the creator's moderation record (#193), which
 * Database watches for whoever is signed in: one module holding a $state
 * object and a snapshot listener, reached the same way notifications are. The
 * bytes are its text — what a warning means, what losing public sharing means,
 * and how to ask for it back — in en-US.json, which every page carries.
 *
 * The last +0.01MB on every entry is "test it" (#1044): the button's label and
 * tip, the note explaining what a scratch project is, and the way back to the
 * guide, all in en-US.json. No new file reaches these entries — the scratch
 * module itself is pulled in by the guide, not by the layout.
 *
 * The bytes move with them, plus the folder and sort strings in en-US.json
 * that every page carries. The projects page's larger +0.03MB is its own five
 * modules and its own share of that text.
 *
 * The projects page's further +5 is the folder feature itself: the folder
 * component, the group controls, the two pure modules that group and order
 * projects, and the announcement builders. All are that page's own; nothing
 * else imports them.
 *
 * Page's next +0.01MB is per-project research consent (#922): a subheader, an
 * explanation, a two-mode toggle, and the paragraphs on the rights page that
 * explain what consenting means, all in en-US.json, which every page carries.
 * No new file and no new subgraph — the same move as the three entries above.
 * Consent text is deliberately long: it is a permission a creator gives, so it
 * says plainly what it covers and what turning it off can and cannot undo.
 *
 * The last +1 file is the cloud badge marking a setting that follows a creator's
 * account (#231): one component reached through the settings dialog, which Page
 * mounts, so it lands on every entry that reaches Page. It is a leaf — an emoji,
 * the tip it already shares with every other widget, and the signed-in check —
 * so it adds only itself and no subgraph. The layout doesn't reach Page and so
 * doesn't move at all; the landing page does reach it, but its file budget had a
 * unit of slack, so only its bytes needed to move. Those bytes are the badge's
 * two sentences in en-US.json, which every entry carries, and they are what tips
 * three of the byte budgets over a hundredth of a megabyte.
 *
 * The last +0.01MB on the layout and Page is choosing whether an inserted emoji
 * is color or monochrome: the mode's label, its two labels and its two tips in
 * en-US.json, which every page carries, plus the run kind that carries the
 * choice through to a font in unicode/emoji.ts, which every page reaches via
 * Emoji and EmojisRepaired. No new file and no new subgraph — the same move as
 * the entries above. The three page budgets had enough slack to absorb it.
 *
 * The last +2 files on every entry are the edit menu's reachability work: `values/numerals.ts`,
 * which holds the numeral tables both the tokenizer's number parsing and the menu's numeral
 * suggestions read (moved out of NumberValue, so its bytes moved rather than grew), and
 * `nodes/suggestionScope.ts`, the one-rule helper deciding whose scope a suggestion for a
 * neighbouring field comes from. Both are leaves reached from the editor, which every entry
 * already carries. The +0.01MB is the menu's new suggestion generators rather than those two
 * files: the numeral tables only moved out of NumberValue, but list and set access, table
 * update, previous, conversion targets, and the numeral encoder are all new code in nodes the
 * editor reaches. The layout's last hundredth is the unit-category table and the locale strings
 * naming each category, which every entry carries in en-US.json.
 *
 * Page's last +0.01MB buys no code at all: making interface chrome unselectable
 * added CSS comments to three components Page already reaches (MarkupHTMLView,
 * Subheader, CreatorView) explaining why each opts back out of the global
 * `user-select: none`. It reaches no new file and no new subgraph — the file
 * count is unchanged — and it deletes more declarations than it adds. Page had
 * 23 bytes of headroom, so a rule that would otherwise read as unexplained
 * couldn't be justified in place without this. The other four entries absorbed
 * it with the slack they had.
 *
 * Adapting project output to a dark canvas (#65) adds three small files to
 * every entry — the OS color-scheme store, the setting, and the pure lightness
 * transform — and a fourth (adaptPreview) to the three that show project tiles.
 * The three tile-showing entries move a hundredth of an MB; the other two
 * absorb it in the slack they had. The transform deliberately
 * lives in its own module rather than on `Color`, because a project tile paints
 * a persisted preview string and must not drag the whole Color structure
 * definition (or colorjs.io, which an earlier draft did pull in here) onto a
 * page that never evaluates a program.
 *
 * Audible re-evaluation cues (#537) add exactly one file to every entry: the
 * setting that turns them on, reached through the settings dialog. The cues
 * themselves — the sound table, the Web Audio graph that renders it, and the
 * driver that watches for reactions — hang off ProjectView, which none of these
 * entries reach, so a page that never evaluates a program carries none of it.
 * The +0.01MB on four of the five is that setting's mode row in en-US.json (a
 * label, two labels, two tips, and a subheader) plus the sentence about cues in
 * the evaluation tour, which every page carries; the landing page had enough
 * slack to absorb it.
 *
 * Making animation audible costs no new file at all — its setting sits in the
 * file the cues setting already occupies, and the figure mapping and the
 * animation layer it hooks hang off ProjectView, which none of these entries
 * reach. The landing page's last hundredth is the second mode row in
 * en-US.json, which is the slack it had been living on since the row above.
 *
 * The +1 file across all five (#298) is faceWords.ts, which says in words what a
 * typeface looks like for creators who can't see it. It is the same kind of move
 * as the three above: one small file whose only imports — the generated face
 * registry and a locale type — were already inside chrome via Fonts.ts, which
 * the settings dialog reaches to render the font chooser. Not a new subgraph.
 * Its ~0.01MB is the same shape as the row above: the module itself, thirty new
 * terms in en-US.json, and four fields per pickable face in faces.generated.ts —
 * a fixed vocabulary rather than a description per font, which is what keeps it
 * to one step instead of growing with the catalogue.
 *
 * Paths on stage (#167) add **no file** to any of these five — the counts below are
 * unchanged, and nothing here reaches `Shape/Path.ts`, `Drawing.svelte.ts` or
 * `PathHandles.svelte`: a Form is only ever constructed by `createDefaultShares`, which
 * none of these entries evaluate, and drawing hangs off ProjectView, which none of them
 * reach either. Every hundredth of an MB it costs is en-US.json, which every page carries
 * — the `Path` block's docs and names, the two new `Shape` flags, one toolbar tip, and the
 * announcements for drawing a path and editing its points. Three of the five had the slack
 * to absorb it; Page and projects moved a hundredth for the form, galleries a hundredth
 * more for the point handles.
 *
 * Speech bubbles (#75) add **no file** to any of these five, and the counts
 * below are unchanged: `Bubble.ts` is only ever constructed by
 * `createDefaultShares`, which none of these entries evaluate, and
 * `AnimatedText.svelte` hangs off the stage's output views, which none of them
 * reach. The landing page's +0.01MB is en-US.json, which every page carries —
 * the `Bubble` block's docs and names for seven inputs, the `Phrase.bubble`
 * input, and the clause the description template gained so a spoken line is
 * described once rather than twice. The other four had the slack to absorb it.
 *
 * The layout's last +0.01MB is alignment guides (#117): the seven anchor words
 * and the four sentences naming what a moved output lined up with, in
 * en-US.json, which every page carries. The snapping itself is not in this
 * number and must not be — `snap.ts` and the three modules around it are
 * reached only from the stage's output views, so no entry here reaches them and
 * no file count moves. The other four budgets had enough slack to absorb the
 * text.
 *
 * Language and region names as tags (#1220) add **three files** to all five:
 * `locale/tagNames.ts`, the region-name table it indexes
 * (`locale/regionNames.generated.ts`), and `conflicts/UnknownRegion.ts`. These
 * are reached through `nodes/Language.ts`, which every one of these entries
 * already carries, and they have to be — a tag is resolved while conflicts are
 * computed, so the name tables cannot be deferred behind a dynamic import the
 * way a rarely-used view can. The +0.03MB is almost entirely the region table's
 * 19KB — 249 regions, each with its own-language name, the language that named
 * it, and CLDR's English name and alternates — plus the new conflict's strings
 * in en-US.json, which every page carries. It sits beside `LanguageCode.ts`,
 * which holds the same shape of data for languages, is four times larger, and
 * is already on every one of these pages.
 *
 * Completing a tag as it's typed adds **no file** and +0.01MB: the prefix
 * matcher in `tagNames.ts`, the completion method on `Language`, and the two
 * dispatch branches in `PossibleEdits.ts` all live in modules these entries
 * already carry. The file counts below are unchanged, which is the useful
 * signal — this is code weight, not new reach.
 *
 * Searching galleries (#299) adds **one file** to `galleries` alone —
 * `routes/[[locale]]/galleries/search.ts`, the `Searchable<Gallery>` adapter —
 * and no file anywhere else. Searching a public gallery's *projects* needs the
 * language runtime to parse them, and deliberately reaches it through the same
 * `DB.loadProjects()` dynamic import the examples search already used: the
 * "no page-wide chrome reaches the language runtime" test above is what caught
 * a static import of `ProjectsDatabase` for the collection name, which would
 * have put ~2MB on a page that shows gallery cards.
 *
 * Curated public galleries (#1311) add **no file** to any of these five and
 * +0.01MB across all of them: the gallery schema's new moderation fields and
 * the moderation state's shared zod schema live in `db/galleries/Gallery.ts`
 * and `db/projects/Moderation.ts`, which every one of these entries already
 * carries, and the new text sits in en-US.json, which every page carries. The
 * moderator's gallery queue and the curator's notice are their own route
 * components and reach none of these. File counts are unchanged, which is the
 * signal that matters — this is code and text weight, not new reach.
 *
 * The glossary forms editor (#1244) adds **no file** to any of these five —
 * `GlossaryFormsEditor.svelte` is reached only from `/localize`, which is not
 * an entry here — and one budget moves by 0.01MB: the fifteen strings the
 * editor needs, in en-US.json, which every page carries. `galleries` is simply
 * the entry that had no slack left; the other four absorbed the same text.
 *
 * Editable annotations (#1275) add **no file** to any of these five and move
 * each budget by 0.01MB, `galleries` (which had the least slack) by 0.02.
 * Modules every page already carried grew: the accessor reflection became a
 * recording proxy, `Markup` gained the source a concretized markup reports,
 * `MarkupHTMLView` and `LocalizedText` gained the derivation that reads it, and
 * `Node`, `Doc`, and `getDocLocales` gained the accessors they hand over —
 * together ~8KB of code and the reasoning for it. `DefaultLocale`, which the
 * reflection now reads to refuse a path en-US hasn't written, was already
 * reachable from all five and costs ~100 bytes of import. File counts are
 * unchanged, which is the signal that matters: this is weight, not reach.
 *
 * The landing page's last +0.01MB is localizing concept links off the index
 * (#572 fallout): `getConceptName` gained a lookup by concept id, and
 * `ConceptLinkUI` uses it where there is no `ConceptIndex` to resolve against —
 * which is every page in this table, since none of them may build one. Before
 * it, every `@Volume` and `@Phrase` on the landing page rendered its English id
 * in all 29 translated locales. Both files were already reachable from all five
 * entries, so the file counts do not move and no subgraph is added; the four
 * other budgets absorbed the same ~4.5KB without moving at all.
 *
 * Adding a locale (fa-AF, #1229) moves `+layout` and `projects` by 0.01MB and
 * the other three not at all. It adds no file and no subgraph — just ~76 bytes
 * in two modules every page already carried: one line in `SupportedLocales.ts`
 * and one in `choosePrompts.generated.ts`, whose Persian phrase is the larger
 * half. These two entries are simply the ones with less than that much slack.
 * Expect this pair to move again, by about this much, each time a locale lands.
 *
 * The durable notice inbox (#938) adds **three files** to every entry and moves
 * each byte budget a little. `Database` watches the signed-in creator's inbox
 * the same way it watches their strikes, so the three modules behind it —
 * the schema and its defensive reader, the pure function that turns a notice
 * into a route, and the store — are reachable from everything. None of them
 * imports a `Project`, which is the reachability the test below actually
 * guards. What they replace is not a module but code inside two databases: the
 * pushed writes that put a notification in a map the moment a snapshot arrived,
 * which is why a notification was lost on reload and why "clear all" meant two
 * different things. Expect this to come back down when the derived
 * chat-moderation walk goes away with the gallery dashboard.
 *
 * Converging chat moderation (#938) is **net +1 file** on every entry, and a
 * little weight with it. `ChatDatabase` now reaches the two callables that own
 * reporting and deciding — a participant naming their own reviewers, or setting
 * their own reported message back to `approved`, are things a client must not
 * be able to do — which is +2. Deleting `src/db/notifications.svelte.ts` gives
 * one back: the in-memory map it held, and the moderation queue exported from
 * the notification component beside it, are both replaced by server state.
 *
 * Delivering a decision to the people it is about (#938) moves `Page` and
 * `projects` by 0.01MB and adds no file. It is the text: four notice headers,
 * the two labels that introduce which rule a decision found broken and the
 * note that came with it, and the way in to the moderation queue — all in
 * `en-US.json`, which every entry carries. `Moderation.ts`, which the bell now
 * reads flag descriptions from, was already reachable from all five.
 *
 * Saying who moderates what (#938) moves `Page` by 0.01MB and nothing else. It
 * adds no file: the rights page's paragraph on speech grew by ~78 bytes when
 * the blanket "we won't moderate anything in private projects" became the true
 * statement — a private project is unmoderated, and putting it in a gallery
 * makes that gallery's curators responsible for it and its chat. It lives in
 * `en-US.json`, which every entry here carries, and `Page` is simply the one
 * with less than that much slack.
 *
 * Chat translation (#1214) moves every entry by the same 0.005MB and adds no
 * file. It is text again, and all of it in `en-US.json`: fourteen strings for
 * the two language pickers, the progress and failure messages, and the line
 * that says when the browser did the translating on the reader's own device,
 * plus a paragraph on the rights page saying what is sent where and what is
 * kept. Every entry moving by an identical amount is the tell that it is one
 * shared file rather than a subgraph — the feature's own modules
 * (`getLocalTranslator`, `chooseTranslator`, the language mapping) hang off
 * `ChatView`, which none of these five reaches.
 *
 * Remembering which language a reader reads chats in is **+1 file** on the four
 * entries that reach `SettingsDatabase`, and none on the layout, which doesn't.
 * `ChatLanguageSetting.ts` is one small file importing only `Setting` — the
 * same shape as the camera and microphone settings beside it, and the case this
 * file's rule above allows a file budget to move by one for. Not a subgraph: it
 * is what keeps a reload from looking as though the translations had been
 * thrown away, when only the choice had.
 *
 * Redesigning the collaborate tile around a table of people is text again, and
 * on balance nearly a wash: twelve locale keys out (five role paragraphs, four
 * plural role labels, two tour steps, a gallery explanation, and the "start a
 * chat" button, which went when a chat became something you make by talking)
 * against fourteen in (the privilege words, the table's own labels, two
 * announcements, a tour step, the first-use prompt, and the row naming who can
 * see the chat). `Page.svelte` is the one entry with no slack left for the few
 * hundred bytes of difference, so only its byte budget moves; the components
 * themselves hang off `CollaborateView`, which none of these five reaches.
 *
 * Floating a field's validation message is **+1 file** on every entry:
 * `validationMessage.ts`, the placement both text widgets share. It is a pure
 * function with no imports of its own — the case this file's rule above allows
 * a file budget to move by one for — and it is in all five graphs because
 * `TextField` and `TextBox` are. It buys a message that nothing can clip,
 * paint over, or mis-position — it goes in the top layer, which is the only
 * place immune to all three, since a field's ancestors routinely carry a
 * `z-index` or a `transform` and either one traps a merely-fixed element. One
 * place decides where a message goes, rather than two that drift.
 *
 * Pointing the tutorial at the interface tours (#984) is **+3 files** and
 * +0.01MB on every entry, and all three files are the leaf case this file's
 * rule allows: `tours.ts`, which names each tour and has no runtime imports at
 * all so that `ConceptLink` can validate a `@Tour/<id>` reference without the
 * parser reaching into components; `ToursSetting.ts`, one more settings leaf
 * reached through `SettingsDatabase` exactly like the folder settings above;
 * and `TourLink.svelte`, which renders such a reference as the control that
 * starts the tour. They are in all five graphs because every page reaches
 * markup, and markup reaches `ConceptLinkUI`.
 *
 * What the tours *say* is deliberately not here: the step lists live in
 * `tourSteps.ts`, which only the project view imports. Keeping them with the
 * names would have been tidier and would have moved seven more kilobytes of
 * explanation into four pages that cannot run a tour — the leak this file
 * exists to catch, just a small one. The bytes that do move are the three
 * files plus the tours' two new glossary terms and the tutorial's skip and
 * wait strings in en-US.json, which every page carries.
 *
 * Remembering which chat threads a creator has read (#821) is **+1 file** on
 * every entry, and it is the settings-leaf case again: `ChatThreadsSetting.ts`
 * imports only `Setting`, exactly like `ChatLanguageSetting` and `ToursSetting`
 * above, and is reached through `SettingsDatabase`. Having read a thread is
 * true of the person rather than the device, so it has to ride in the creator's
 * settings for the "new replies" marker to mean anything on a second device.
 * The reply, reaction, and code-reference *views* are not here and must not
 * become so: they hang off `ChatView`, which none of these five reaches, and
 * the two modules behind them (`chats/threads.ts`, `chat/chatAnnounce.ts`) are
 * imported only from there.
 *
 * The bytes those two features move are text again, and text every page
 * carries: the thread, reaction, and code-reference strings in en-US.json,
 * plus the template-input declarations generated from them. That is +0.01MB
 * on three of the five, and +0.02 on the layout and `Page.svelte`, which had
 * the least slack.
 *
 * **The byte caps carry deliberate headroom, and did not used to.** They were
 * last set to the then-exact reach of each entry, which sounds strict and is
 * really a trap: what this test exists to catch is a new *dependency* — an
 * import that drags the evaluator or colorjs.io onto a page that has no use for
 * it, worth tenths of a megabyte — and a cap with no slack instead fails on a
 * paragraph of explanation added to a shared widget. That happened twice in one
 * change: a comment in `Contexts.ts` and then comments in `TextField` and
 * `CreatorView`, all of them files every page reaches by design. So each cap is
 * now the next round number above its entry, leaving a few kilobytes of room
 * for prose while staying far below what a real leak costs. The file counts are
 * unchanged and stay exact, since those *do* move one at a time and are the
 * sharper signal.
 *
 * Multiple node selection (#177) adds a field and a few methods to `Caret` and a
 * selection anchor to the carets setting — no new dependency, and no new file,
 * since the anchor setting lives beside the caret one rather than in a module of
 * its own. It spent the last kilobytes of `galleries`' cap, which moves up a
 * round number; the other four still fit.
 *
 * Deriving the editor's writing mode from the code it holds is **+0 files**
 * again, and deliberately so twice over: the eligibility module is reached only
 * from the editor, and its per-source setting was added to the existing
 * `WritingLayoutSetting.ts` rather than a file of its own — a new settings file
 * is reached by all five through `SettingsDatabase`, and would have cost each of
 * them a file, exactly as `CaretAnchorsSetting` did before it was merged into
 * `CaretsSetting`. The bytes that move are that setting's explanation, which
 * every page carries for the same reason.
 *
 * Writing-mode support (#1203) is **+0 files** on all five, which is the fact
 * worth checking: the logical-axis basis the editor's geometry is rebuilt on
 * (`components/editor/util/axes.ts`) is reached only from the editor, and none
 * of these five entries reach the editor. What does move is bytes, and it is
 * the shared-prose case this file's headroom exists for — the `verticalCapable`
 * flag and its explanation in `Scripts.ts`, the resolver in the same file, and
 * the queries added to `Locales`/`LanguageCode`, all of which every page
 * carries because every page resolves a locale. Every byte cap moves up by a
 * hundredth of a megabyte; no file count moves at all.
 *
 * The ASCII fast path in `UnicodeString.getGraphemes` is a few hundred bytes in
 * a module every page already carries, and no new file: segmenting was the
 * largest single cost in parsing a program, so skipping Intl.Segmenter for text
 * that cannot contain a multi-character cluster took `npm run locales` from
 * 134s to 127s and the unit suite from 112s to 72s. `projects` is the one entry
 * with no slack left for it, so only its byte budget moves.
 *
 * The `stream` glossary term (#960) is **+0 files** and a few hundred bytes in
 * `en-US.json`, which every page carries because every page resolves a locale.
 * A glossary term is the cheapest place to put learner vocabulary for exactly
 * this reason: it is data in a file already on every graph, not a module. Only
 * `+layout.svelte` had no room left for it, so only its byte budget moves.
 *
 * The creator's username store (#628) is **+0 files** and about 3KB. Every
 * account now has a username kept in a server-written `handles/{uid}` document
 * rather than derived from a synthesized email address, and the nav chip renders
 * the signed-in creator's — so the store sits on the session path, beside the
 * strikes and notices stores it is modelled on. It imports only what
 * `Database.ts` already reached, and the file count does not move at all,
 * because it displaced the two modules it replaced (`accountExists.ts`, whose
 * bulk email-existence oracle is deleted, and `isValidUsername.ts`). Three
 * budgets had no slack left, so only those three move.
 *
 * The join flow's own strings (#628) are the other half of the same change and
 * the familiar kind: asking where someone lives and when they were born, and
 * offering a choice between a password and an emailed link, needs about thirty
 * strings in `en-US.json`, which every page carries because every page resolves
 * a locale. **+0 files** again — the country list and the date patterns the
 * birthday fields are ordered by were both already on every graph, for language
 * tags and for `Moment`. The remaining two budgets move by a hundredth.
 *
 * App Check (#1299) is **+0 files** and under a kilobyte: the attestation
 * accessor and its explanation in `firebase.ts`, plus the strings for switching
 * how you sign in. The App Check SDK itself is emphatically *not* in these
 * numbers and must never be — it is loaded through a dynamic `import()`, which
 * is its own chunk, and a static import would put both it and reCAPTCHA's
 * script into what every first-time visitor downloads. `staticImportsOf` is what
 * would catch that, and the two budgets with no slack move by a hundredth.
 *
 * Character name aliases are **+0 files** and a few hundred bytes: an optional
 * field on the character schema and a second query in `getByName` that runs
 * only when the first misses. A creator can rename themselves now, which moves
 * their characters with them — but `@oldname/Character` is a language token
 * that may sit in anyone's project, so the old name has to keep resolving, and
 * a lookup that falls back is far cheaper than rewriting other people's source.
 * One budget had no slack left.
 *
 * The section addressed to schools and districts (#697) is **+0 files** and
 * about two kilobytes: what we can and can't promise a district, and the
 * subject and prompts of the inquiry email the page composes, all in
 * `en-US.json`, which every page carries because every page resolves a locale.
 * The prefilled message has to be locale strings rather than markup — the
 * tokenizer's mailto rule stops at the address, so a query string would lex as
 * words — which is why the copy lands here rather than in a route's own module.
 * The two budgets with no slack left move by a hundredth.
 *
 * Literal types checking values rather than types (#398's prerequisite) is **+0
 * files**: `NumberType` already imported `NumberValue` and `TextType` already
 * reached `TextValue` through `TextLiteral`, so the new `acceptsValue` overrides
 * added no edge to any graph. What moves is a few hundred bytes of method and
 * explanation in `NumberType`, `TextType`, and `UnionType`, which every page
 * carries because every page parses.
 *
 * Number ranges (#398) are **+3 files** on all five, which is the honest cost of
 * a new basis value type and the reason the file counts move here at all: a range
 * is a `Type` (`RangeType`), a `Value` (`RangeValue`), and a unit deriver shared
 * with numbers (`DerivedUnit`), and every page reaches all three because every
 * page parses and every parse can produce one. The basis itself (`RangeBasis`)
 * arrives through `Basis`, which every page already reached. This is the same
 * shape as the Pattern sublanguage before it, and it is a genuine addition rather
 * than a leak — there is no lazier place to put a type the parser can emit. The
 * bytes follow the files, plus the en-US strings the new type documents.
 *
 * Characters in galleries (#822) are **+0 files** on all five and about twelve
 * kilobytes: a field on the character schema, a gallery schema version, the
 * membership writers on `GalleryDatabase`, and the chunked gallery listeners on
 * `CharactersDatabase`, plus the en-US strings for the two new sections and
 * the tabs their settings are grouped into, which every page carries because
 * every page resolves a locale. Every one of those modules was already on every graph —
 * `Database` constructs both facades eagerly — so nothing new is reached and
 * the file counts do not move at all. That is the distinction this test exists
 * to draw: bytes added to a module already present are a feature's honest
 * weight, where a file count that moves is a leak. `Character.ts` deliberately
 * still imports only the standalone color modules, so putting gallery
 * membership on a character pulls no part of the language runtime onto a page
 * that merely lists tiles.
 *
 * Hardening that feature's cross-listener sweep is **+1 file** on all five, and
 * it is the honest kind: `isSweepable` decides whether a locally-cached thing
 * a listener stopped matching may be deleted, and `CharactersDatabase` now
 * needs that answer as much as `ProjectsDatabase` does. It was reachable only
 * through the projects database, which is loaded on demand, so importing it
 * into a facade `Database` constructs eagerly puts it on every graph. The
 * alternative was restating the rule in a second place — and the rule is
 * "when may we throw away the only copy of someone's work", which is exactly
 * the kind that must not be written twice and drift. The module imports
 * nothing and is forty lines, so the bytes barely move.
 *
 * Splitting the three queries that carried two or more `array-contains` clauses
 * is **+0 files** and under two kilobytes, almost all of it the comments saying
 * why. Firestore permits one such clause per query, including inside an `or()`,
 * so the user's galleries listener, the base projects listener, and the
 * character alias lookup were each rejected outright and never delivered
 * anything — live updates arrived only from the local cache, which is why it
 * read as flaky sync rather than as a broken query. Each is now one listener per
 * clause, unioned. The three page budgets with no slack move by a hundredth.
 *
 * Not sending the server's own fields on a gallery update is **+0 files** and
 * about a kilobyte, again mostly the comment. `firestore.rules` allows an update
 * only if `moderation`, `moderatedAt`, `flags` and `words` are absent or
 * unchanged, and the `galleryEdited` trigger rebuilds `words` on every change,
 * so writing the whole document was denied whenever the trigger had moved on —
 * silently, and in a way that wedged the gallery's listener for the rest of the
 * session. Two more budgets had no slack.
 *
 * Refusing to retry a write the rules will never accept (#1349, #1350) is
 * **+1 file**, and it is the move this rule allows: `rulesFields.ts` is one leaf
 * module that imports nothing, holding the three field lists `firestore.rules`
 * states so a client can send exactly what a rule admits. It is a file rather
 * than a constant on each facade precisely so `rulesFieldsSync.test.ts` can
 * compare it against the rules without standing up Firebase — which is the
 * whole point, since nothing else holds the two in step and every drift between
 * them is a silently dropped write. Nothing else costs a file: the classifier
 * lives beside `firebaseErrorDetail`, which reads the same errors, and the token
 * refresh beside `ensureAuth`. Every byte budget moves by a hundredth, and the
 * landing page's by two: that is the module, the new save-failure message, and
 * its translation into every locale.
 *
 * Stating who may read and write a how-to once (#907) is **+1 file**, and the
 * same move for the same reason. `howToAccess.ts` is a leaf that imports only
 * types, holding the predicates the interface gates on so they can be checked
 * against `firestore.rules` — by the same table the emulator tests use — without
 * standing up Firebase. It reaches these entries through `ChatDatabase`, which
 * needs it to decide a how-to chat's participants: expanded-access viewers are
 * part of that conversation, and reading them from the wrong document is what
 * made the whole feature inert. A file rather than four `$derived` expressions
 * in Svelte components, because a component's gate cannot be tested at all and
 * dies with the next redesign. Every byte budget moves by a hundredth, which is
 * the module itself — it is mostly comment, and pulls in nothing that was not
 * already here.
 *
 * Making the server own a gallery's derived viewer lists (#1352) is **+0 files**
 * and moves one budget by two ten-thousandths: `Gallery.withExpandedGallery`
 * gets shorter and its comment gets longer, which is the trade this rule exists
 * to make visible rather than to prevent.
 *
 * The markup editor (#1307) is **+0 files** and a few kilobytes spread across
 * every budget: the thirty-five names and spoken confirmations its commands need
 * in `en-US.json`, the `rich` flag and caret-insertion affordance on
 * `FormattedEditor`, and the soft-wrap and prose plumbing in `Contexts.ts` and
 * `RootView.svelte` — all in files every page already carries, because every page
 * resolves a locale and renders markup. The editor itself is deliberately NOT on
 * any of these graphs: `FormattedEditor` imports it dynamically, and the toolbar
 * is rendered from inside the editor rather than beside it, precisely because
 * `MarkupHTMLView` reaches every page and a static import would drag the caret
 * model, the parser, and the evaluator onto all five. That is what the
 * runtime-reachability test below checks, and it stays green. Four of the five
 * byte budgets move by a hundredth; the landing page's does not, since it renders
 * no markup editor and pays only for the locale strings.
 *
 * Showing one source in two views (#534) is **+0 files** and moves two byte
 * budgets by a hundredth each. The view is a second tile rather than a pane, so
 * the whole feature is a handful of id helpers on `Layout` and `Tile` — modules
 * every page already carries, because the layout model is reached from the
 * project tile that renders a preview — plus five locale strings. Rendering a
 * name in the reader's chosen language adds a counterpart lookup to `Basis` and
 * a few lines to `Token.localized`, which is why the second increment lands on
 * the pages that carry the language runtime rather than on the landing page.
 * Nothing new joins any graph: the editor, the toolbar, and the annotations
 * sidebar were already off these and stay off them.
 *
 * Extending `Scene` (#547) is **+0 files** on every graph and moves four of the
 * five byte budgets by a hundredth. The `Spotlight` stream and the `Slate` it carries
 * are reached only through `createDefaultShares`, which no page's static graph
 * touches; what every page does carry is `en-US.json`, and the transport's five
 * new binds, `Spotlight`, and `Slate`'s five fields are about four kilobytes of
 * documentation in it. The `projects` budget already had room for them.
 *
 * Parsing a how-to with its spacing intact (#1364) adds `toMarkup` to whatever
 * reaches `HowTo.ts`, which the projects page does through `LocalesDatabase`. It
 * is a 27-line wrapper over `parseMarkup` and `toTokens`, both of which every one
 * of these graphs already carried via `parseLocaleDoc` — so this is under a
 * kilobyte, and only `projects` had no room left in its hundredth.
 *
 * Attaching a leading doc to what it touches (#1374) is **+0 files** and about 3.5KB
 * net: the rule itself in `parseProgram`, the snapshot rollback `Tokens` needed because
 * parsing a doc can split a token, and the blank line `getPreferredSpaces` has to print
 * so a program's own doc survives a reparse — parser modules every one of these graphs
 * already carried, with `publishedShare.ts` a kilobyte smaller for losing the fallback
 * that issue existed to remove. Only `projects` had no room left in its hundredth, again.
 *
 * Cross-project code sharing (#8) is **+11 files** on every graph, all of them conflicts
 * or the one module that raises them. A conflict is constructed synchronously during
 * analysis, so the node that can raise it must import it statically: `Borrow` carries the
 * five a `↓` can report, `Program` carries `UnexampledKit`, and `publishedShare.ts`
 * carries the two a `↑` can report — plus the two bases those eight share,
 * `KitBorrowConflict` and `PublishedShareConflict`, which is one module each against four
 * and three copies of the same forty lines. That last one
 * stays a leaf of its own deliberately — folding it into `Source.ts`, where `getShares`
 * lives, would make `Bind` ↔ `Source` a module cycle, the trade
 * `registerTypeResolutions.ts` already exists to refuse.
 *
 * Enforcing where a `↑` may sit (#1373) adds no file: `MisplacedShare` was already here
 * through `Bind`, and `FunctionDefinition` and `StructureDefinition` now raise it through
 * the same `nodes/util.ts` they already imported. It is ~2KB of rule and comment on files
 * already on the graph. It lands alongside #1374's parser growth, and the two are each
 * under their ceilings alone and over together — so `Page`, `galleries` and `projects`
 * all move a hundredth. That interaction is invisible to either pull request on its own;
 * merging main in before measuring is the only way to see it.
 *
 * Reaching a kit's exports through its name (#1373) is **+2 files** on every graph,
 * `KitType` and `KitValue`. Both are structural rather than optional: `PropertyReference`
 * resolves `colors.sunset` during analysis and `Borrow` binds the namespace during
 * evaluation, and both are synchronous, so neither can be imported lazily. They are the
 * smallest pair that does it — a type with no grammar and a value that delegates to the
 * evaluation `Borrow` already holds. The dotted type annotation that comes with it
 * (`s•colors.Sprite`) adds no file at all, only a field to `NameType` and an arm to the
 * type parser, which is why only `galleries` moves for it. The alias (`↓ warm: @bo/colors
 * 3`) adds none either: its scope entry is a `Bind` annotated with the kit's type, which
 * is the definition kind scope lookup already understands. Reporting a collision between
 * two borrows is **+1**, `DuplicateBorrow` — a conflict is constructed synchronously
 * during analysis, so the node that raises it imports it statically, the same rule the
 * eleven above follow.
 *
 * What must never join these graphs
 * is the kit *database*: a page that merely lists projects has no business being able to
 * fetch anyone's code, so `Database.loadKits()` imports it dynamically the way
 * `loadProjects` does. Wiring it as an eager field instead was +2 files on all five —
 * exactly what this test exists to catch. The registry, the kit page, and the publish
 * panel are all off these graphs too; they are reached through the guide and the share
 * dialog, neither of which any of these entries touches.
 *
 * Letting a visitor watch a public gallery's how-tos (#1375) is **+1 file** on every
 * graph: `db/Watchers.ts`, a ref-counted subscription registry with no imports at all.
 * It is on these graphs because both `GalleryDatabase` and `HowToDatabase` hold one, and
 * every page carries those. Sharing is the point of it — four surfaces show one gallery's
 * how-tos, and without a registry they would each open their own listener — so it cannot
 * be lazy: the decision to share has to be made at the moment a surface asks. Eighty
 * lines, and it knows nothing about Firestore, which is also why it is a leaf rather than
 * something folded into either database.
 *
 * The safety net under that watch — a listen stream can wedge after the transport is
 * interrupted and then deliver nothing, with no error to catch — is another kilobyte in
 * `HowToDatabase`, and `projects` is the one graph with no room left in its hundredth.
 * Same as #1364 and #1373 before it.
 *
 * Listing a how-to in the guide (#906) is **+1 file** on every graph and no new bytes to
 * speak of: `db/howtos/howToDocument.ts` is the version constants and the two pure
 * constructors, moved out of `HowToDatabase.svelte.ts` so that a test can reach them.
 * That file value-imports `#db/Database`, so anything importing it pulls the whole
 * database graph in — which is why `rulesFieldsSync.test.ts` could not hold `makeHowTo`
 * against the create rule until the split. It imports only what `HowToDatabase` already
 * imported, so it opens no door; the same extraction #1175, #836 and #1301 each made.
 *
 * Crediting the people who made things (#906) is **+1 file** on the two graphs that
 * show project tiles: `app/Contributors.svelte`, which is `ProjectPreview`'s own byline
 * lifted out so a community how-to and a kit in the guide can be credited the same way
 * rather than each growing one. It reaches nothing `ProjectPreview` did not, and
 * `ProjectPreview` loses the same markup. The rule deciding whole handles from
 * truncated ones (`db/creators/attribution.ts`) is nine lines and no imports.
 *
 * The landing page's last hundredth is the second pass over that interface: two more
 * group headings in the guide's how-to section and the section naming where a how-to
 * stands with the guide, all of it en-US.json, which every page resolves.
 *
 * Four of the five byte budgets move a hundredth with it, and none of it is new reach:
 * the schema's four listing fields and the paragraphs saying why each is server-owned,
 * the accessors that read them, and the helper every whole-document write now goes
 * through so a client cannot send a field the rules refuse. `projects` had room.
 *
 * Every byte budget moves a hundredth with it, and all of it is the two databases: the
 * public watch and its lifecycle in `GalleryDatabase`, and in `HowToDatabase` the query,
 * the mode that decides between watching and reading through, and the GC bookkeeping that
 * a listener which starts and stops on navigation needs. About twenty kilobytes of code
 * and the comments explaining why each filter is load-bearing. Nothing new is reached:
 * these are modules every page already carried.
 *
 * Saving a value as a file is **+0 files** and a few hundred bytes: the sixteen
 * strings the export dialog needs in `en-US.json`, which every page carries
 * because every page resolves a locale. Nothing that serializes a value is in
 * these numbers and none of it must be — `OutputView` reaches only `canExport`,
 * an O(1) class test, and the dialog that reshapes a value into rows or JSON is
 * loaded through a dynamic `import()` in `ValueExportButton`. A static import
 * there put this page over its budget, which is how we know the door is real.
 * `galleries` is the one entry with no slack left, so only its byte budget
 * moves.
 *
 * Telling a signed-out creator where their work is saved is **+0 files** and
 * a few hundred bytes: three strings in `en-US.json` and a second branch in
 * `Status.svelte`, the footer's save-status dialog, which every page already
 * mounts. `galleries` again had no slack, so only its byte budget moves.
 *
 * Posing a phrase's glyphs (`Phrase.poses`) is **+0 files**: the glyph splitting,
 * markup runs and per-glyph views are reached only through a dynamic `import()`
 * in `AnimatedText`, which a static import put over three budgets. What moves is
 * the input's name and doc in `en-US.json`, a few hundred bytes `Page.svelte`
 * had no slack for, so only its byte budget moves.
 *
 * A script as the third part of a locale's identity (#1457) is **+0 files** and a
 * few hundred bytes on the three entries with no slack: parsing and printing the
 * subtag, the locale-level direction/layout helpers in `LanguageCode.ts`, and a
 * region name checked against the script it is shown in (`tagNames.ts`). All of
 * it is in modules every page already carried, because every page decides its
 * `dir` and `lang` from its locale, which is exactly what this changes.
 *
 * `Formation`, the arrangement whose places a program computes, is **+0 files**: the
 * arrangement and the `Group` body that computes its places are basis, which no page
 * reaches. What moves is its documentation and `Group.places` in `en-US.json`, which every
 * page resolves; the two entries with no slack move by a hundredth.
 *
 * Refusing a creator's structure that implements `Arrangement`, `Form` or `Effect` is
 * **+1 file** on every graph, `ClosedInterface`: a conflict is constructed synchronously
 * during analysis, so `StructureDefinition`, which raises it, imports it statically, the
 * same rule `DuplicateBorrow` follows. `galleries` had no byte slack for it either.
 */
// These are ceilings, not measurements: raise one only for code that genuinely belongs on
// the page's graph, never to quiet a leak. Bytes creeping is usually `en-US.json` growing,
// since every page resolves a locale — the kit conflicts' explanations and the five basis
// math functions' documentation are both that, and neither moved a file count. Files
// creeping is a door opening, and is the number to look at first.
// Raised by two leaf files. `EmailNotificationsSetting` is registered
// in `SettingsDatabase`, which every page reaches through `Database`, and a
// setting has to be registered there to sync at all. `countPending` is reached
// by the notification bell, which `Page` mounts — hence the layout budget
// moving by one file and the rest by two. Every byte ceiling went up by a
// hundredth of a megabyte with them and with the email copy in en-US.json.
// The superuser claim adds one leaf file to four of the five: `reviewer.ts`,
// which answers "may this creator review anything" for the notification bell,
// the home page's new link, and /moderate's own gate. It was three copies of one
// derivation before, and Page reaches it through the bell — hence four budgets
// moving by a file and the layout's not moving at all. The /admin page, its
// callables, and its table props reach none of these entries.
//
// Every byte ceiling moves by a hundredth with it: `en-US.json` carries the new
// page's copy and the two link subtitles, and every page resolves a locale. The
// rest is comments — the claim table in `getClaim.ts` and the three privilege
// helpers in `Moderation.ts`, both of which every page already reached, which is
// why the client half of this change was put in those two files rather than in a
// module of its own.
// Proxying as a creator (#1313) adds exactly one leaf file to all five:
// `proxySession.ts`, which answers whether this *tab* is a read-only session
// looking at somebody else's Wordplay. It has to be on every graph because it
// The layout carries one more than the rest: `ProxyNotification`, the standing
// banner that says whose Wordplay this tab is looking at. It is deliberately
// thin — a username string rather than a CreatorView, and its one shared key
// comes from `proxySession.ts` rather than from `#db/admin` — because the root
// layout is the most constrained graph in the app; the first draft cost four
// files instead of one.
//
// is asked at module init by both `firebase.ts` (which persistence to use) and
// `Database.ts` (which local database to open) — before anything else exists,
// and synchronously, since Dexie and Auth are constructed right there. That is
// also why it imports nothing at all: anything it reached would join five
// graphs with it. It is the file-budget-moves-by-one case this file's rule
// above describes, and three byte ceilings move a hundredth with it.
//
// Email accounts for class students (#1347) are **+0 files** on all five: the
// roster reader and the address test live in the teach route and in a leaf only
// it reaches, and `Creator` deliberately keeps its own spelling of the
// synthesized domain rather than importing that leaf — doing otherwise put
// `username.ts` and `isValidEmail.ts` on all five graphs at once. What moves is
// a few hundred bytes into two modules every page already carried:
// `TeacherDatabase`, whose gallery lookup became two membership queries because
// the rules no longer let anyone list every class, and `rulesFields`. Only the
// byte ceiling with no slack left moves.
//
// The type-soundness pass adds one leaf file to all five: `nullable.ts`, the
// helpers (`first`, `isDefined`, `must`, …) that answer "is this present" where
// an index read or a lookup used to be asserted. `Basis` reaches it, so every
// page does; it imports nothing, so one file is all it can ever cost. Every
// byte ceiling moves a hundredth with it: the helpers' own doc comments, plus
// `Node.ts` gaining the overloads that let `replaceChild` and `nodes` be typed
// without a cast. Its sibling `guards.ts` (`isRecord`, `isStringArray`) is the
// second leaf the same pass adds to all five: fetched locale bundles are now
// checked before they are trusted, and `LocalesDatabase` is on every page.
// `isLocaleText.ts` is the third, and it is a file of its own rather than a
// function in `LocaleText.ts` because `DefaultLocale` is read at module init
// by the node tree: importing a *value* from the locale type module there
// closes a cycle, and the constant reads as undefined.
// The byte ceilings move another hundredth for the schemas those checks are
// made of: every version a stored project, gallery, chat, how-to, presence
// record, or updates bundle may have is now a zod schema a read is parsed
// against, where before the shape was asserted.
// They move a third and last hundredth for `noUncheckedIndexedAccess` itself,
// which is on repo-wide as of this pass. It adds **+0 files**: what it costs is
// a line or two wherever an index read used to be taken on faith — a hoisted
// local and its check, a `for…of` in place of a counter — spread across the
// parser, the node tree, the locale machinery and the widgets, all of them
// files these graphs already carried. Nothing new joins a graph for it, and
// nothing can: the flag changes how existing reads are typed, not what any
// module imports. `Page` and the landing page move two hundredths rather than
// one, because the widgets and the token views they carry are where unchecked
// index reads were densest. A future pass should expect this ceiling to come
// back down rather than keep climbing, since the checks replace asserted reads
// rather than adding to them.
// The keyboard-shortcut pass is **+0 files**: `shortcuts.ts` keeps its
// zero-import property, which is the whole reason it exists apart from the
// command table, and the new convention helpers live in `chords.ts`, which only
// a test imports. What moves is bytes in that one file — the named-key label
// table that replaced each command's `keySymbol`, the ARIA spelling of a chord
// (the attribute does not accept the glyphs we were passing it), and the
// paragraph recording which chords macOS takes for itself, plus the six strings
// the shortcut table needs for its column headers, its two new sections and the
// commands that have no chord at all. Only the byte ceilings with no slack left
// move.

// Per-creator keybindings (#826) add **+1 file** to all five:
// `KeybindingsSetting.ts`, reached through `Database`, which every page carries.
// It is the settings-leaf case this file's rule allows a file budget to move by
// one for — it imports only `Setting` and zod, both already on every graph, so
// one file is all it can ever cost. The command table is *not* pulled in with
// it: the overrides are a plain map keyed by command id, and `shortcuts.ts`
// keeps its zero-import property, which is what stops the language runtime
// following a tooltip onto the landing page. Every byte ceiling moves a
// hundredth with the file, its rules, and the schema version that stores it.

// Exporting an account (#152) is **+0 files** and a few hundred bytes on every
// graph: the strings the profile card and the archive's own README need in
// `en-US.json`, which every page carries because every page resolves a locale,
// and two announcement kinds in `announcerQueue.ts`. It is the en-US.json case
// the rule above allows, and nothing else follows it here — `src/db/export` is
// reached only by a dynamic import inside the button's own handler, so neither
// the query surface nor the zip writer is on any of these graphs. Four of the
// five byte ceilings had no slack left and move; the galleries page absorbed it.

// A project file that can be brought back (#152) adds **+1 file** to all five:
// `src/examples/preamble.ts`, reached through `examples.ts`, which every page
// carries via `ProjectsDatabase`. It is the settings-leaf case this file's rule
// allows a file budget to move by one for — it imports nothing at all, so one
// file is all it can ever cost, and keeping the format's metadata syntax in its
// own module is what lets the corpus guard and the parser share one definition
// of where a preamble lives. The import machinery itself is NOT here: the
// picker and `importProject.ts` are reached only from the projects page, whose
// own budget therefore moves by **+2 files** rather than one: `ImportProject.svelte`
// and `importProject.ts`. Both are small leaves — the control imports only Button
// and Notice, and the decider only the parser it shares with the corpus guard. Three byte ceilings with no slack left move
// by a hundredth, which is that module plus the strings the import control and
// its failures need in en-US.json.

// Content-hashed locale URLs add **+1 file** to all five:
// `src/db/locales/localeAssets.generated.ts`, reached through `versioned.ts`,
// which every page carries via `LocalesDatabase`. It is the leaf case this
// file's rule allows a file budget to move by one for — it imports nothing at
// all, being a generated table of content hashes, so one file is all it can
// ever cost. It holds only data on purpose: `versioned` is reachable from
// `UnknownName` by way of `localeNameIndex`, so the `$app/env` import
// it used to carry would have put a SvelteKit virtual module on the basis graph
// and broken `npm run locales` under tsx. The ~12KB it adds buys back a
// 130-145KB re-download of a creator's locale on every deploy that does not
// touch one, which is about two thirds of them. Every byte ceiling moves: four
// by a hundredth, and the layout's by two, having sat just under its old one.

// Gallery vanity paths (#180) move **no file count**, and that is deliberate
// rather than lucky. The fold, the resolution ladder and the callable wrappers
// are reached only from the two gallery routes: `findGalleryByPath.ts` exists
// precisely so `GalleryDatabase` — which every page carries — does not import
// them. Putting the ladder on the database instead cost all five graphs two
// files, which is the door this file exists to keep shut.
//
// What does land in chrome is the schema's v5 and the path accessors on
// `Gallery.ts`, plus the field's strings in en-US.json — the same two shapes as
// #774's character path curves and #1175's zoom feedback. Every byte budget
// moves by a hundredth.

// The spacing-scale guard (#1419) is **+0 files** and moves two byte budgets by
// a hundredth. Nothing new is imported: the bytes are the `/* scale: <reason> */`
// and `/* physical: <reason> */` comments the two CSS guards require in the
// components they exempt, plus the four new steps in app.html's scale. Comments
// in files every page already carries are exactly what a byte budget is supposed
// to absorb without a file count moving — and the alternative to writing the
// reason down is an exemption nobody can review.

// Explaining what an image's own color means for its glyphs moves one more byte
// budget by a hundredth: the text lives in en-US.json, which `DefaultLocale`
// puts on every graph. Prose in a file every page already carries is what these
// budgets are for absorbing.

// The `Image` output (#471) is **+0 files over budget** and moves two byte budgets by a
// hundredth. A new output type is reachable from anything that renders output, so its
// definition and its view land on every graph that already carries `Phrase` and `Shape`;
// what a budget is for here is making that visible, not preventing it. The view is
// deliberately small — a canvas and a span per cell, no measuring and no poses — which is
// most of why this is hundredths rather than a subgraph.

// Calling a function value is **+0 files** and moves two byte budgets by a
// hundredth. A function-typed input could not be called — `Evaluate` asked the
// callee's type for a definition, and a type that was written down rather than
// inferred has none — so the bytes are `getFunctionType`/`getExpectedInputs` in
// `Evaluate.ts` and the pushed-value count `StartEvaluation` now carries, in two
// files every page already reaches. Only the two entries with less than a
// hundredth of headroom moved.

// The add-source dialog (#559, #560) is **+0 files** and moves one byte budget by a
// hundredth. Nothing it imports lands on a page graph — a camera, a raster sampler and
// an image decoder are reached only from `ProjectView`, which no audited entry carries.
// The bytes are its strings in en-US.json, which `DefaultLocale` puts on every graph.

// Live locale editing in dev is **+0 files** and moves one byte budget by a hundredth.
// Nothing it imports lands on a page graph — the watcher lives in `scripts/` and is
// reached only from `vite.config.js`. The bytes are the `import.meta.hot` handler in
// `Database.ts` taking the locale the watcher names, and the note in `LocalesDatabase`
// explaining why a refresh is scoped to one locale rather than all thirty-one. Prose in
// two files every page already carries is what these budgets are for absorbing.

// Reposting a how-to (#1065) is **+0 files** and moves every byte budget by a
// hundredth. The callables are their own module (`howToReposts.ts`), reached only
// from the how-to page, so the functions SDK stays off every graph. The bytes are
// the schema version, the reposts listeners and `moveRepost` in
// `HowToDatabase.svelte.ts`, the repost predicates in `howToAccess.ts`, and the
// strings in en-US.json — all in files every page already carries.

// Reading each language in its own voice (#111) is **+1 file on the layout** and
// moves every byte budget by one to three hundredths. The file is
// `spokenLanguage.ts`, a leaf — its only imports are types — that the
// Announcer needs to turn a message's language marks into `lang` runs, and the
// Announcer is on every page. The per-part bookkeeping lives in `TextValue.ts`
// and `MarkupValue.ts` rather than modules of its own, since every graph that
// renders output already carries both; the bytes are that bookkeeping.

// Read aloud (#1015) is **+0 files** and moves one byte budget by a hundredth.
// The button and the reader are dynamically imported by `Speech`, so neither is
// on any graph; the bytes are its two device settings in `SaySetting.ts` (kept
// there rather than in a file of their own, which would have cost a file on
// every graph), their rows in `Settings.svelte`, and their strings in en-US.json.

// Moving to subpath imports (`#components/…`, SvelteKit 3) is **+1 file on every
// graph**, and none of it is new code. The walker now reads package.json's
// `imports` instead of a copied alias table, and every specifier names its file's
// extension. That exposed `headingLevel.ts`, a leaf already in every bundle: it
// had been imported as `headingLevel.js`, which the old walker could not
// resolve, so it was never counted. Every byte budget moves one or two
// hundredths for the same reason: the walker weighs source text, and each of a
// graph's few thousand specifiers grew by its extension, and Prettier rewrapped
// the lines that grew past its width. Bundled output carries no specifiers or
// whitespace, so no page got heavier.

// Typed links are **+1 file on every graph**: `appPath.ts`, a leaf whose only
// import is types from `$app/types`. Markup links are checked against the routes
// at runtime (`authoredLink`), and markup renders on every page. `galleries` had
// the least byte slack, so its budget moves by a hundredth.

// Screen-reader verbosity is **+1 file on every graph**: `Verbosity.ts`, a leaf
// with no imports that names the three tiers, which `Caret.getDescription` takes
// and the device setting validates against. The setting itself lives in
// `SaySetting.ts` beside read-aloud's, for the reason given there; its row in
// `Settings.svelte` and its strings in en-US.json are the bytes, which move three
// byte budgets by a hundredth.
//
// Seasons (#108) are **+1 file on every graph**: `src/seasons/Season.ts`, a leaf
// with no imports that names the seasons, which the device setting validates
// against. The setting lives in `DarkSetting.ts` beside light and dark so it
// adds no file of its own; palettes are inlined into the HTML by
// hooks.server.ts, and the margins (`SeasonLayer.svelte`), the zone table, and
// Auto's resolution are all dynamically imported. The setting's row in
// `Settings.svelte`, the root layout's effect that names the season, and the
// twelve labels and tips in en-US.json are the bytes, which move each byte
// budget by a hundredth. The landing page moves by two: `StageCast` carries the
// season's motions for its floating cast (the season data itself stays behind a
// dynamic import).

//
// Stage effects are **+0 files** and move every byte budget by a hundredth. The
// ten effect types are basis, which chrome does not reach, and the layer that
// draws them is dynamically imported by StageView; the bytes are their
// documentation in en-US.json, which every page carries, and the guide's four
// new output group headers.
//
// Guide concept links as real links are **+0 files** and move every byte budget
// by a hundredth. A concept link renders on every page, and now carries an href:
// the concept's path, which names the section it is filed under, so `locationOf`
// joins it in `GuideHistory.ts` (already on every graph). The click handler that
// keeps a plain click in place, the chooser's "current but not selected" state in
// `Tabbed` and `Mode`, and Tabbed knowing which tabs sit above a wrapped bar's bottom
// row are the rest.
//
// Label in Name (WCAG 2.5.3) is **+1 file on every graph**: `labelInName.ts`, a
// leaf with no imports that `Button`, `Toggle`, `Switch` and `Annotation` use to
// lead their tip-derived names with the words they show. Page and galleries
// had the least byte slack, so their budgets move by a hundredth.
//
// Creating a late student from the class page is **+0 files** and moves the layout
// and home budgets by a hundredth: its labels, explanations and messages are in
// en-US.json, which every page carries.
//
// Listing only the signed-in creator's own projects, and merging a gallery's
// membership lists rather than replacing them, is +1 file: `isListedFor.ts`, a
// leaf that imports nothing, so the rule can be tested without the database.
// `galleries` had no byte slack, so it moves by a hundredth.
// Each moves by a hundredth, and no file is added, for the data loss fixes in
// the databases every page carries: settings and gallery membership sent as
// changes rather than whole documents, a chat retry that reads before it
// writes, and unsaved projects set aside across a sign-out.
//
// Localization feedback (#1495) is **+0 files** and moves Page, home and projects by a
// hundredth. Remembering localization mode lives in `LocalesSetting.ts`, and the
// confirmation shown after a save (`LocaleEditStatus`) is dynamically imported the first
// time something is saved; the bytes are the save-and-report logic in the two text
// components every page renders and six new strings in en-US.json.
//
// Explaining a blocked camera or microphone (#1476) is **+0 files** and moves the
// layout by a hundredth: four strings in en-US.json saying where each browser keeps
// the setting, and the watcher in `permissions.ts` that starts the project when
// it is allowed.
//
// Keeping one slip from being many conflicts (#1146) is **+3 files** on every entry,
// because every page parses markup and so carries the parser and the nodes: two leaves
// that import nothing that wasn't here, and a conflict. `delimiterRecovery.ts` pairs
// delimiters before a parse (it took the one file each budget had to spare),
// `lexicalRecovery.ts` decides where unclosed text and documentation end, and
// `damage.ts` is the one place that says when a type or a definition is too broken to
// judge anything by. `UnopenedDelimiter` is raised by the nodes that can lack an open,
// synchronously, so they import it statically, as every conflict's nodes do. The bytes
// are those four, the stops in `Tokens` and `parseExpression` that use them, the
// tokenizer's rereading of a damaged source and its splitting of a definition's name
// from the input it ran into when their `(` was deleted, and three strings in `en-US.json`. `causes.ts`, which groups and filters conflicts and imports a
// dozen of them, is reached only by the project and the editor, and is on none of these.
//
// Retrying a font download that dropped is **+0 files** and moves `Page.svelte` by a
// hundredth: the retry lives in `Fonts.ts`, which every page carries because every page
// loads faces, and a face that failed once used to stay in a fallback for the session.
// The projects page moves by a hundredth too, for Physics' outline wait (its live
// re-check, limit and status), which that page reaches through its previews.
//
// Stopping the tutorial highlight's re-measure loop is **+0 files** and moves the projects
// page by a hundredth (`Page.svelte` fits in the hundredth #1586 took): `repeatUntilStopped`
// lives in `deferToIdle.ts`, which every page already carries, and the highlight now clears
// its timer and listens for scrolls.
//
// Approving a machine translation where it is shown is **+0 files** and moves the
// layout, Page, home and galleries by a hundredth: the approval records in
// `LocalizationDexie.ts`, the button in the two text components every page renders,
// and seven strings in en-US.json.
//
// Menus that lead with what fits (the notes of a melody, the units a
// tempo takes) stay within the file budgets, and move home and projects by
// a hundredth: `expectedUnits.ts` and `numeralGroup.ts`, beside the menu code in the
// same graph, and the rules in `Menu.ts` that order by them. Playing a changed note is
// imported when one changes, so it isn't here.
//
// Making a gallery's curator a reader of its projects is **+0 files** and moves Page and
// projects by a hundredth: a curator may no longer save a student's project, so taking one
// out of a gallery is a three-field update that `GalleryDatabase`, which every page carries,
// has to build itself instead of handing the whole document to the projects database.
//
// Handling only what a snapshot changed is **+1 file on every graph**: `changed.ts`, a
// leaf that imports nothing, which the chat, character and how-to databases every page
// carries use to stop parsing every document they hold each time one of them is saved.
//
// Keeping what someone has read apart from the conversation is **+1 file on every
// graph**: `chatReads.ts`, a leaf that imports nothing, which holds the rule the chat
// database and the digest function both answer "is this unread" by.
//
// Giving every project a card is **+1 file on every graph**: `projectCard.ts`, a leaf
// that imports nothing, which the gallery database every page carries needs because it
// writes a project's gallery and so has to write the same on its card. It moves Page
// and the galleries page by a hundredth.
//
// Listing a gallery's projects from their cards is **+0 files** and moves the projects
// page by a hundredth: a tile renders from a card, so the tile and `Project.getCard`
// carry what a card's description and link are derived from. The reader of other
// people's cards is imported by the pages that list them, so it isn't here.
//
// Keeping a chat's messages as documents of their own is **+0 files** and moves every
// graph by a hundredth: the chat database every page carries now sends a message as
// its own document, listens to an open conversation's newest ones, and reads a message
// from either place while chats are moved. It goes back down when the list is retired.
//
// The fixes from the audit of that release are **+0 files** and move the layout, the
// home page and the galleries page by a hundredth: a member's removal from a gallery is
// stamped and retried without cards, a curator's leftover copy of a project is read
// from the cloud, the card check repairs one card at a time when a batch is refused,
// and the bell reads a project's name from its card.
//
// Restarting a listener that ended in an error that may pass is **+0 files** and moves
// Page and the projects page by a hundredth: `Database.listen` and its use by the
// project, gallery, character, how-to and chat listeners, all of which every page carries.
//
// A teacher changing a student's password is **+0 files** and moves the galleries page
// by a hundredth: seven strings for the class page in the en-US text every page
// carries. The call itself is in its own module, which only the class page imports.
//
// Asking to teach in the app is **+0 files** and moves the home page by a hundredth:
// the strings for the request form, the queue and the approval email in the en-US
// text every page carries. The form and the queue are imported only by their pages.
//
// Ending storage transactions when a page is kept for the Back button is **+1 file on
// every graph**: `endTransactionsOnLeave.ts`, a leaf that imports only a type, which both
// of the app's local databases call and every page carries both. It moves the layout by a
// hundredth, with saving to the device while a cloud save is stalled.
//
// Versioning the other static folders is **+0 files** and moves the projects page by
// a hundredth: four hashes in the generated table `versioned()` already reads, one a
// folder and not one a file, which is what keeps it to a few hundred bytes.
//
// Asking the CDN for the public galleries is **+1 file** on the galleries page alone:
// `publicGalleries.ts`, a leaf that imports nothing, in place of two hundred document
// reads a visit.
//
// Reading an account's public name document is **+0 files** and moves `Page` and the
// galleries page by a hundredth: about a kilobyte in `CreatorDatabase`, which every
// page carries, in place of a function call and an App Check token for each name.
//
// The micro:bit streams are **+0 files** and move the layout and the home page by a
// hundredth: their names and docs, and the start gate's three strings, in the en-US
// text every page carries, and the projects page by another for the card a stage shows
// while such a project runs without a board. The streams and the board connection reach
// none of these graphs.
//
// micro:bit setup is **+0 files** and moves `Page` and the galleries page by a
// hundredth, for the setup dialog's strings in the en-US text. The dialog and its USB
// library are loaded only when a student opens setup.
test.each([
    // Each raised by a hundredth for chatReads.ts and for a how-to's social fields
    // being sent as changes (a view, a bookmark, a reaction) rather than as the map.
    ['src/routes/+layout.svelte', 549, 4.41],
    ['src/components/app/Page.svelte', 572, 4.67],
    ['src/routes/[[locale]]/+page.svelte', 587, 4.76],
    ['src/routes/[[locale]]/galleries/+page.svelte', 593, 4.78],
    ['src/routes/[[locale]]/projects/+page.svelte', 601, 4.81],
])('%s stays within its import budget', (entry, maxFiles, maxMB) => {
    const reach = reachFrom(entry, Root);
    expect(
        reach.files.size,
        `${entry} reaches ${reach.files.size} files`,
    ).toBeLessThanOrEqual(maxFiles);
    expect(
        reach.bytes / 1024 / 1024,
        `${entry} carries ${(reach.bytes / 1024 / 1024).toFixed(2)}MB`,
    ).toBeLessThanOrEqual(maxMB);
});

test("the landing page's carousel stays behind its dynamic import", () => {
    // The carousel is the one thing on the landing page that runs a program, so
    // it reaches the evaluator, the output layer, and the editor's node views.
    // It may only ever be loaded through `showcase.ts`'s `import()`; a static
    // import of it anywhere on the page's graph would put all of that back into
    // what a first-time visitor downloads, and the reachability test below
    // would fail with it.
    const reach = reachFrom('src/routes/[[locale]]/+page.svelte', Root);
    expect(reach.files.has('src/components/app/Showcase.svelte')).toBe(false);
});

test('no page-wide chrome reaches the language runtime', () => {
    // The layout, the footer, and the landing page are what every visitor
    // loads. None of them runs code, so none of them may carry the machinery
    // that does. Each of these was a real door once: markup rendering pulled
    // the editor and evaluator, the database built projects eagerly, and the
    // footer's notifications named projects by constructing them.
    for (const entry of [
        'src/routes/+layout.svelte',
        'src/components/app/Page.svelte',
        'src/routes/[[locale]]/+page.svelte',
        // Listing projects doesn't require being able to run them: these
        // render from stored data and load the runtime only on an action.
        'src/routes/[[locale]]/galleries/+page.svelte',
        'src/routes/[[locale]]/projects/+page.svelte',
        'src/routes/[[locale]]/gallery/[galleryid]/+page.svelte',
    ]) {
        const reach = reachFrom(entry, Root);
        for (const [name, target] of Object.entries(Runtime)) {
            const chain = reach
                .chainTo(target)
                ?.map((f) => f.split('/').pop())
                .join(' -> ');
            expect(
                reach.files.has(target),
                `${entry} reaches ${name} via ${chain}`,
            ).toBe(false);
        }
    }
});
