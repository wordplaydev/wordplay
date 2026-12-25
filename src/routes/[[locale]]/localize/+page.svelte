<script lang="ts">
    import { isExternalURL } from '#util/appPath.ts';
    import { includesString } from '#util/nullable.ts';
    import { isRecord, isStringArray } from '#util/guards.ts';
    import Link from '#components/app/Link.svelte';
    import Notice from '#components/app/Notice.svelte';
    import PageHeader from '#components/app/PageHeader.svelte';
    import Spinning from '#components/app/Spinning.svelte';
    import Writing from '#components/app/Writing.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import LocalizationQuality from '#components/localization/LocalizationQuality.svelte';
    import TemplateInputsPanel from '#components/localization/TemplateInputsPanel.svelte';
    import GlossaryFormsEditor from '#components/localization/GlossaryFormsEditor.svelte';
    import TermsEditor from '#components/localization/TermsEditor.svelte';
    import {
        getAnnouncer,
        getUser,
        isAuthenticated,
    } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import Checkbox from '#components/widgets/Checkbox.svelte';
    import ConfirmButton from '#components/widgets/ConfirmButton.svelte';
    import FormattedEditor from '#components/widgets/FormattedEditor.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import Mode from '#components/widgets/Mode.svelte';
    import Note from '#components/widgets/Note.svelte';
    import Options, {
        type Group,
        type Option,
    } from '#components/widgets/Options.svelte';
    import Tabbed from '#components/widgets/Tabbed.svelte';
    import TextBox from '#components/widgets/TextBox.svelte';
    import TextField from '#components/widgets/TextField.svelte';
    import Title from '#components/widgets/Title.svelte';
    import { scrollBehaviorFor } from '#components/app/scrollKeys.ts';
    import { animationFactor, Locales, locales } from '#db/Database.ts';
    import { getFunctionsInstance } from '#db/firebase.ts';
    import LocaleEditStatus from '#components/localization/LocaleEditStatus.svelte';
    import {
        approveLocaleText,
        commitLocaleEdit,
        deleteAllLocaleEdits,
        deleteLocaleEdit,
        isApprovable,
        isApproved,
        localeEdits,
        localeEditSources,
        localeReviews,
        unapproveLocaleText,
        type LocaleEditResult,
    } from '#db/locales/LocalizationDexie.ts';
    import DefaultLocale from '#locale/DefaultLocale.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';
    import {
        isMachineTranslated,
        isUnwritten,
        toLocaleString,
    } from '#locale/LocaleText.ts';
    import {
        checkPluralBranches,
        checkTemplateInputs,
    } from '#locale/templateInputs.ts';
    import { getPluralCount } from '#locale/plurals.ts';
    import { withoutAnnotations } from '#locale/withoutAnnotations.ts';
    import {
        APPROVE_SYMBOL,
        CANCEL_SYMBOL,
        CONFIRM_SYMBOL,
        MACHINE_TRANSLATED_SYMBOL,
        REVERT_SYMBOL,
    } from '#parser/Symbols.ts';
    import { isName } from '#parser/Tokenizer.ts';
    import { debounced } from '#util/debounce.svelte.ts';
    import { searchItems } from '#util/search.ts';
    import { getKeyTemplatePairs } from '#util/verify-locales/LocalePath.ts';
    import { FirebaseError } from 'firebase/app';
    import { httpsCallable } from 'firebase/functions';
    import { onMount, tick, untrack } from 'svelte';
    import { Emotion } from '../../../lore/Emotion';
    import { isUpdatesKey } from '#locale/UpdatesBundle.ts';
    import { localeGoto } from '#util/localeGoto.ts';
    import { SvelteMap } from 'svelte/reactivity';
    import type Tutorial from '../../../tutorial/Tutorial';
    import type { TutorialMode } from '../../../tutorial/TutorialMode';
    import {
        tutorialModeOf,
        tutorialProgressAt,
        tutorialTextAt,
    } from '../../../tutorial/tutorialTextAt';
    import { isDefined } from '#util/nullable.ts';
    import { localizeFields } from './localizeSearch';
    import parseOverrideKey from './overrideKey';

    /** qualityChoice value meaning "show only unwritten or machine-translated strings". */
    const QUALITY_NEEDS_WORK = 1;

    /** The `LocalePath` string of the top-level `guidance` field (top-level keys
     *  serialize with a leading dot). Shown in its own block, not in the list. */
    const GUIDANCE_PATH = '.guidance';

    /** A glossary term's other written forms, which the Glossary tab edits as a
     *  whole list. They carry the `[plain]` tag, so without this they would also
     *  appear here as a positional tuple, and a leftover per-index edit landing
     *  after a whole-list one would overwrite an element — or, if the new list
     *  were shorter, reject the entire bundle. */
    const FORMS_PATH = /^glossary\.[^.]+\.forms$/;

    /** Which workspace tab is showing: 0 about/guidance, 1 the string editor,
     *  2 the word list (terms), 3 the glossary's written forms, 4 submission.
     *  Defaults to the about tab so first-time contributors get oriented. */
    let tab = $state(0);

    /** Result of the last submit attempt. */
    let submitResult = $state<
        'success' | 'error' | 'limit' | 'skipped' | undefined
    >(undefined);

    /** True when a submission left out edits whose official text has changed. */
    let someSkipped = $state(false);

    /** URL of the GitHub pull request opened by the most recent successful
     *  submit. Shown as a clickable link in the success Notice so contributors
     *  can comment on or follow their PR. Emulator runs return a
     *  `emulator://dry-run/...` URL; we don't render it (no real PR exists). */
    let submittedPrUrl = $state<string | undefined>(undefined);

    /** Free-text description of the current batch of edits the contributor is preparing. */
    let bundleDescription = $state('');

    /** Whether the contributor has confirmed the batch is not spam. */
    let notSpamConfirmed = $state(false);

    /** Authenticated user (or null/undefined when not logged in). */
    let user = getUser();

    /** Index of the bundle item the contributor is currently reviewing in the submit section. */
    let bundleViewIndex = $state(0);

    /** Anchor element at the top of the workspace; scrolled into view when the
     *  contributor clicks a bundle item to jump back to the editor. */
    let workspaceTop = $state<HTMLElement | undefined>(undefined);

    /** Narrows an unknown JSON value to a non-null record, returning undefined if it
     *  isn't an object. Lets us walk the lazily-fetched JSON Schema without sprinkling
     *  `as Record<string, unknown>` everywhere. */
    function asRecord(value: unknown): Record<string, unknown> | undefined {
        return isRecord(value) ? value : undefined;
    }

    /** Lazily fetched JSON Schema for the LocaleText type. Used to look up the
     *  per-field [plain]/[formatted]/[name]/[emotion] tag (which decides the editor
     *  to use) and the human description shown beside each dropdown option. */
    let schema = $state<Record<string, unknown> | undefined>(undefined);
    onMount(async () => {
        const response = await fetch('/schemas/LocaleText.json');
        if (response.ok) schema = await response.json();
    });

    /** Follow a JSON Schema `$ref` (e.g. `#/definitions/Foo`) within `s` and return
     *  the referenced subschema, or undefined if the path doesn't resolve. */
    function resolveRef(
        s: Record<string, unknown>,
        ref: string,
    ): Record<string, unknown> | undefined {
        const parts = ref.replace('#/', '').split('/');
        let node: unknown = s;
        for (const part of parts) {
            const record = asRecord(node);
            if (!record) return undefined;
            node = record[decodeURIComponent(part)];
        }
        return asRecord(node);
    }

    /** Resolve the TSDoc description string for a dotted locale path by walking the
     *  JSON Schema. Handles three subtleties:
     *   1. Paths from `getKeyTemplatePairs` for top-level string fields have a
     *      leading dot (e.g. `.guidance`); empty segments are skipped.
     *   2. `Record<K, V>` types emit `additionalProperties` instead of enumerated
     *      properties; the walker falls back to that so paths like `token.SOMENAME`
     *      resolve.
     *   3. Leaves with no description of their own (e.g. each Record-value entry)
     *      inherit the nearest ancestor's description that has a recognized tag. */
    function getDescription(pathStr: string): string | undefined {
        if (!schema) return undefined;
        const parts = pathStr.split('.').filter((p) => p.length > 0);
        let node: Record<string, unknown> | undefined = asRecord(
            asRecord(schema.definitions)?.['LocaleText'],
        );
        let inheritedDescription: string | undefined;
        for (const part of parts) {
            if (!node) return undefined;
            const ref = node['$ref'];
            if (typeof ref === 'string') node = resolveRef(schema, ref);
            if (!node) return undefined;
            const desc = node['description'];
            if (typeof desc === 'string' && getEditorType(desc) !== undefined)
                inheritedDescription = desc;
            const props = asRecord(node['properties']);
            const next = asRecord(props?.[part]);
            if (next === undefined) {
                const additional = asRecord(node['additionalProperties']);
                if (additional !== undefined) {
                    node = additional;
                    continue;
                }
                return undefined;
            }
            node = next;
        }
        if (!node) return inheritedDescription;
        const desc = node['description'];
        if (typeof desc === 'string') return desc;
        const ref = node['$ref'];
        if (typeof ref === 'string') {
            const resolved = resolveRef(schema, ref);
            const resolvedDesc = resolved?.['description'];
            if (typeof resolvedDesc === 'string') return resolvedDesc;
        }
        return inheritedDescription;
    }

    type EditorType = 'plain' | 'formatted' | 'name' | 'emotion';

    /** Extract the editor type tag (e.g. `[plain]`) from a TSDoc description string.
     *  Returns undefined if the description has no recognized tag — which is the
     *  signal that this locale key isn't translator-facing and should be skipped. */
    function getEditorType(
        description: string | undefined,
    ): EditorType | undefined {
        if (!description) return undefined;
        if (description.includes('[emotion]')) return 'emotion';
        if (description.includes('[name]')) return 'name';
        if (description.includes('[formatted]')) return 'formatted';
        if (description.includes('[plain]')) return 'plain';
        return undefined;
    }

    /** Every leaf path/value pair in the currently active locale, produced by the
     *  shared `getKeyTemplatePairs` walker from `#util/verify-locales/LocalePath.ts`. */
    const allPaths = $derived.by(() => {
        return getKeyTemplatePairs($locales.getLocale());
    });

    /** True if any string in this pair carries the machine-translation annotation. */
    function isMT(pair: (typeof allPaths)[number]) {
        const val = pair.value;
        if (typeof val === 'string') return isMachineTranslated(val);
        if (Array.isArray(val)) return val.some((v) => isMachineTranslated(v));
        return false;
    }

    /** True if a pair needs translator attention — i.e. any of its strings are
     *  unwritten, or machine-translated and not approved here. Used by the
     *  quality filter and counts. */
    function needsWork(pair: (typeof allPaths)[number]) {
        const val = pair.value;
        if (
            (typeof val === 'string' || isStringArray(val)) &&
            isApproved(activeReviews, pair.toString(), val)
        )
            return false;
        if (typeof val === 'string')
            return isMachineTranslated(val) || isUnwritten(val);
        if (Array.isArray(val))
            return val.some((v) => isMachineTranslated(v) || isUnwritten(v));
        return false;
    }

    let filterQuery = $state('');

    /** Top-level locale keys, in the order they appear as section options. */
    const sectionOrder = [
        'glossary',
        'token',
        'node',
        'basis',
        'input',
        'output',
        'ui',
        'gallery',
        'moderation',
    ] as const;

    /** The full section key list including the leading "all" pseudo-section.
     *  Indexed by `qualityChoice`-style 0..N values. */
    const sectionKeys = ['all', ...sectionOrder] as const;

    type SectionKey = (typeof sectionOrder)[number];

    /** Type guard for the SectionKey union; lets `sectionOf` narrow without an `as`. */
    function isSectionKey(s: string | undefined): s is SectionKey {
        return s !== undefined && includesString(sectionOrder, s);
    }

    /** Map a leaf locale path to its section. Top-level string fields (e.g. `guidance`)
     *  serialize as `.guidance` from LocalePath.toString(), so the first non-empty
     *  segment is the section key. Anything unrecognized falls back to `ui`. */
    function sectionOf(path: string): SectionKey {
        const head = path.split('.').find((p) => p.length > 0);
        return isSectionKey(head) ? head : 'ui';
    }

    /** Builds a LocaleTextAccessor that resolves to the localized label for a
     *  section, used as the group heading in the dropdown when no section is active. */
    function sectionLabelAccessor(s: SectionKey) {
        return (l: {
            ui: { page: { localize: { section: Record<SectionKey, string> } } };
        }) => l.ui.page.localize.section[s];
    }

    /** Quality mode choice: 0 = all strings, 1 = only machine-translated. Defaults
     *  to machine-translated since that's the most likely thing a contributor
     *  wants to review when opening the workspace. */
    let qualityChoice = $state(1);

    /** Section mode choice: 0 = all, 1..N = sectionOrder[index - 1]. */
    let sectionChoice = $state(0);

    const activeSection = $derived(
        sectionChoice === 0 ? undefined : sectionOrder[sectionChoice - 1],
    );

    /** All paths that have a recognized editor type (i.e., editable here),
     *  pre-decorated with the data each filter step needs. */
    const editablePaths = $derived.by(() => {
        const paths = allPaths.filter(
            (p) =>
                // Guidance is this locale's own writing conventions, not a
                // translation of an English string, so it has no English
                // reference and doesn't belong in the list; it gets its own
                // block at the top of the page instead.
                p.toString() !== GUIDANCE_PATH &&
                !FORMS_PATH.test(p.toString()) &&
                (schema === undefined ||
                    getEditorType(getDescription(p.toString())) !== undefined),
        );
        return paths.map((p) => {
            const pathStr = p.toString();
            return {
                pair: p,
                pathStr,
                description: getDescription(pathStr),
                section: sectionOf(pathStr),
                needsWork: needsWork(p),
                isMT: isMT(p),
            };
        });
    });

    type EditableEntry = (typeof editablePaths)[number];

    /** The languages to fold search text and queries with. */
    const searchLanguages = $derived($locales.getLanguages());

    /** Searchable records (path, description, value), rebuilt only when the
     *  editable paths or active locale change — not per keystroke. */
    const searchRecords = $derived(
        editablePaths.map((e) => ({
            ref: e,
            fields: localizeFields(
                e.pathStr,
                e.description,
                e.pair.value,
                searchLanguages,
            ),
        })),
    );

    /** A debounced copy of the query so the list doesn't re-search per keystroke. */
    const debouncedFilter = debounced(() => filterQuery);

    /** The search results for the current query, or null when there's no query
     *  (meaning "everything matches, in the default order"). */
    const searchMatched = $derived.by(() => {
        // Clearing the filter takes effect immediately (don't wait out the
        // debounce); this also lets editFromBundle reveal a path without the
        // visibility guard racing the debounce and dropping the selection.
        if (filterQuery.trim() === '') return null;
        const q = debouncedFilter.current.trim();
        return q === '' ? null : searchItems(searchRecords, q, searchLanguages);
    });

    /** Set of matching entries, for the filter predicate. */
    const matchedSet = $derived(
        searchMatched === null ? null : new Set(searchMatched.map(([e]) => e)),
    );

    /** Rank of each matching entry (search order), for sorting the list. */
    const matchRank = $derived(
        searchMatched === null
            ? null
            : new Map(searchMatched.map(([e], i) => [e, i])),
    );

    /** True if the entry matches the current text filter (or no filter is set). */
    function matchesQuery(e: EditableEntry): boolean {
        return matchedSet === null || matchedSet.has(e);
    }

    /** True if the entry passes the current quality filter. */
    function matchesQuality(e: EditableEntry): boolean {
        return qualityChoice !== QUALITY_NEEDS_WORK || e.needsWork;
    }

    /** True if the entry belongs to the currently-active section (or no
     *  section is restricted). */
    function matchesSection(e: EditableEntry): boolean {
        return activeSection === undefined || e.section === activeSection;
    }

    /** Total count of unwritten or machine-translated strings across the whole locale. */
    const totalWorkCount = $derived(
        editablePaths.filter((e) => e.needsWork).length,
    );

    /** Count of editable strings per section ('all' is the union). Reflects the
     *  current quality + text filters but varies the section dimension so each
     *  tab shows what *that* tab would contain if selected. */
    const workCountBySection = $derived.by(() => {
        const counts = new Map<SectionKey | 'all', number>();
        for (const s of sectionKeys) counts.set(s, 0);
        for (const e of editablePaths) {
            if (!matchesQuality(e) || !matchesQuery(e)) continue;
            counts.set('all', (counts.get('all') ?? 0) + 1);
            counts.set(e.section, (counts.get(e.section) ?? 0) + 1);
        }
        return counts;
    });

    /** Per-button annotations for the section <Mode>: one count per button. */
    const sectionAnnotations = $derived(
        sectionKeys.map((s) => `(${workCountBySection.get(s) ?? 0})`),
    );

    /** Per-button annotations for the quality <Mode>. Same filter chain minus
     *  the quality step. */
    const qualityAnnotations = $derived.by(() => {
        let allCount = 0;
        let workCount = 0;
        for (const e of editablePaths) {
            if (!matchesSection(e) || !matchesQuery(e)) continue;
            allCount += 1;
            if (e.needsWork) workCount += 1;
        }
        return [`(${allCount})`, `(${workCount})`];
    });

    /** The full filter chain: quality → section → text, applied to editable
     *  paths and sorted MT-first. The dropdown and the navigation arrows both
     *  draw from this list. */
    const filteredOptions = $derived.by(() => {
        return editablePaths
            .filter(
                (e) =>
                    matchesQuality(e) && matchesSection(e) && matchesQuery(e),
            )
            .sort((a, b) => {
                // When searching, order by match relevance first.
                if (matchRank !== null) {
                    const delta =
                        (matchRank.get(a) ?? 0) - (matchRank.get(b) ?? 0);
                    if (delta !== 0) return delta;
                }
                // Otherwise (or to break ties), machine-translated entries first.
                if (a.isMT === b.isMT) return 0;
                return a.isMT ? -1 : 1;
            })
            .map((e) => ({
                value: e.pathStr,
                label: e.pathStr,
                description: e.description,
            }));
    });

    /** Either grouped (when no section filter) or flat (when one section is active). */
    const dropdownOptions = $derived.by<Group<Option>[] | Option[]>(() => {
        if (activeSection !== undefined) return filteredOptions;
        const buckets = new Map<SectionKey, Option[]>();
        for (const opt of filteredOptions) {
            const s = sectionOf(opt.value);
            const arr = buckets.get(s);
            if (arr) arr.push(opt);
            else buckets.set(s, [opt]);
        }
        return sectionOrder
            .map((s) => {
                const options = buckets.get(s);
                return options === undefined
                    ? undefined
                    : { label: sectionLabelAccessor(s), options };
            })
            .filter(isDefined);
    });

    const editorTypePrefix: Record<EditorType, string> = {
        plain: '[T]',
        formatted: '[*T*]',
        name: '[N]',
        emotion: '[🙂]',
    };

    let selectedPath = $state<string | undefined>(undefined);

    /** The underlying input/textarea of the currently shown editor, bound
     *  separately per editor type because `bind:view` is invariant. The
     *  template-inputs panel reads whichever is currently rendered. */
    let textInputView = $state<HTMLInputElement | undefined>(undefined);
    let textAreaView = $state<HTMLTextAreaElement | undefined>(undefined);
    /** The rich markup editor, which owns its caret: `$name` chips insert through
     *  it rather than by splicing at the mirror field's selection, whose offsets
     *  index the `¶…¶`-wrapped source in code units. */
    let formattedEditor = $state<
        { insert: (insertion: string) => void } | undefined
    >(undefined);

    // Drop the selection if filter changes push it out of the visible list, so
    // the editor doesn't keep targeting an orphaned entry the contributor can't
    // see in the dropdown.
    $effect(() => {
        if (
            selectedPath !== undefined &&
            !filteredOptions.some((o) => o.value === selectedPath)
        )
            selectedPath = undefined;
    });

    const selectedPair = $derived(
        allPaths.find((p) => p.toString() === selectedPath),
    );
    const selectedDescription = $derived(
        selectedPath !== undefined ? getDescription(selectedPath) : undefined,
    );
    const editorType = $derived(getEditorType(selectedDescription));

    /** Which underlying editor element to feed to the TemplateInputsPanel. */
    const editorView = $derived<
        HTMLInputElement | HTMLTextAreaElement | undefined
    >(editorType === 'formatted' ? textAreaView : textInputView);

    /** True if every declared input is referenced, no legacy `$N` refs
     *  remain, no unknown `$name` typos exist, and every count chooses one
     *  version of the sentence per plural form this language has.
     *  Non-templated fields are always clean. */
    const templateInputsClean = $derived.by(() => {
        if (selectedPath === undefined) return true;
        const check = checkTemplateInputs(selectedPath, editedText);
        if (check === undefined) return true;
        const plural = checkPluralBranches(
            selectedPath,
            editedText,
            getPluralCount($locales.getLanguages()[0] ?? ''),
        );
        return (
            check.unused.length === 0 &&
            check.numeric.length === 0 &&
            check.unknown.length === 0 &&
            (plural === undefined ||
                (plural.arity.length === 0 && plural.missing.length === 0))
        );
    });

    /** Tuple index explicitly set by the contributor (via tuple-nav or a deep-link
     *  from the bundle viewer). When undefined, `selectedIndex` derives a default
     *  from the selected pair's shape. Cleared whenever `selectedPath` changes,
     *  so a fresh selection starts at its natural default. */
    let manualIndex = $state<number | undefined>(undefined);

    // Reset the manual index on every path change so the next selection picks up
    // its natural default (0 for tuples, undefined for plain strings).
    let lastSelectedPath: string | undefined = undefined;
    $effect(() => {
        if (selectedPath !== lastSelectedPath) {
            manualIndex = undefined;
            lastSelectedPath = selectedPath;
        }
    });

    const selectedIndex = $derived(
        manualIndex !== undefined
            ? manualIndex
            : selectedPair && Array.isArray(selectedPair.value)
              ? 0
              : undefined,
    );
    const arrayLength = $derived(
        selectedPair && Array.isArray(selectedPair.value)
            ? selectedPair.value.length
            : 0,
    );

    const currentSourceText = $derived.by(() => {
        if (!selectedPair) return '';
        const val = selectedPair.value;
        if (typeof val === 'string') return withoutAnnotations(val);
        if (Array.isArray(val) && selectedIndex !== undefined)
            return withoutAnnotations(val[selectedIndex] ?? '');
        return '';
    });

    /** Lowercased word frequencies across every editable string in the active locale.
     *  Used to spot words in a draft that occur only once anywhere, hinting at typos
     *  or inconsistent vocabulary. */
    const localeWordCounts = $derived.by(() => {
        const counts = new Map<string, number>();
        function add(s: string) {
            const text = withoutAnnotations(s);
            const matches = text.toLowerCase().match(/\p{L}+/gu);
            if (!matches) return;
            for (const w of matches) counts.set(w, (counts.get(w) ?? 0) + 1);
        }
        for (const p of allPaths) {
            const val = p.value;
            if (typeof val === 'string') add(val);
            else if (Array.isArray(val))
                for (const v of val) if (typeof v === 'string') add(v);
        }
        return counts;
    });

    /** Words in the current draft that appear at most once across the locale.
     *  Populated on a typing dwell and cleared when the contributor picks a
     *  different string. */
    let singletonWords = $state<string[]>([]);

    /** Tokenize a draft into Unicode letters (works across scripts) and return the
     *  unique words whose locale frequency is at most one. */
    function computeSingletons(text: string): string[] {
        const matches = text.toLowerCase().match(/\p{L}+/gu);
        if (!matches) return [];
        const seen = new Set<string>();
        const result: string[] = [];
        for (const w of matches) {
            if (seen.has(w)) continue;
            seen.add(w);
            if ((localeWordCounts.get(w) ?? 0) <= 1) result.push(w);
        }
        return result.sort();
    }

    // Debounced singleton check: recompute ~1s after the contributor stops typing.
    // Skipped when the editor is showing the saved value (no draft delta) so we
    // don't flag every word in the source text after the contributor navigates
    // to a new entry.
    $effect(() => {
        const text = editedText;
        const baseline = currentOverride ?? currentSourceText;
        if (text === baseline) {
            singletonWords = [];
            return;
        }
        const timer = setTimeout(() => {
            singletonWords = computeSingletons(text);
        }, 1000);
        return () => clearTimeout(timer);
    });

    // Clear stale singleton results when the targeted cell changes.
    $effect(() => {
        selectedPath;
        selectedIndex;
        singletonWords = [];
    });

    /** Walk a record (the active locale or DefaultLocale) along a dotted path and
     *  return the resolved annotation-free string. Returns `''` when any segment is
     *  missing or the leaf isn't a string / tuple element. Used by both the source-
     *  text resolver for bundle items and the English reference renderer. */
    function resolveLocaleString(
        root: unknown,
        path: string,
        index: number | undefined,
    ): string {
        let node: unknown = root;
        for (const seg of path.split('.').filter((p) => p.length > 0)) {
            const record = asRecord(node);
            if (!record) return '';
            node = record[seg];
        }
        if (typeof node === 'string') return withoutAnnotations(node);
        if (Array.isArray(node)) {
            if (index !== undefined) {
                const item = node[index];
                if (typeof item === 'string') return withoutAnnotations(item);
                return '';
            }
            // A whole list — a glossary term's forms — reads as words, the way
            // the bundle shows the revised list beside it.
            if (node.every((item) => typeof item === 'string'))
                return node.map(withoutAnnotations).join(', ');
        }
        return '';
    }

    /** The English (DefaultLocale) text for the currently-selected cell. Shown below
     *  the editor as a reference, so translators can see the source they're translating. */
    const currentEnglishText = $derived(
        selectedPath === undefined
            ? ''
            : resolveLocaleString(DefaultLocale, selectedPath, selectedIndex),
    );

    const currentKey = $derived.by(() => {
        if (selectedPath === undefined) return undefined;
        return selectedIndex !== undefined
            ? `${selectedPath}.${selectedIndex}`
            : selectedPath;
    });

    /** BCP-47 string for the locale the contributor is currently editing.
     *  Used as the scoping key for all reads/writes to LocalizationDexie so
     *  edits made under one locale don't surface under another. */
    const activeLocaleString = $derived(toLocaleString($locales.getLocale()));

    /** True when the active locale is the source locale (en-US). Its "English
     *  reference" would just duplicate the text being edited, so we hide it. */
    const editingSourceLocale = $derived(
        activeLocaleString === toLocaleString(DefaultLocale),
    );

    /** Pending edits for just the active locale (path → revised text, or a
     *  whole revised list for a path the Glossary tab owns). */
    const activeLocaleEdits = $derived(
        $localeEdits.get(activeLocaleString) ??
            new Map<string, string | string[]>(),
    );

    /** Texts approved for the active locale (path → the text approved). */
    const activeReviews = $derived($localeReviews.get(activeLocaleString));

    /** The official text each edit for the active locale replaced. */
    const activeSources = $derived($localeEditSources.get(activeLocaleString));

    /** Everything at the selected path, when a person could approve it. */
    const approvable = $derived.by(() => {
        const value = selectedPair?.value;
        return (typeof value === 'string' || isStringArray(value)) &&
            isApprovable(value)
            ? value
            : undefined;
    });

    const selectedApproved = $derived(
        approvable !== undefined &&
            selectedPath !== undefined &&
            isApproved(activeReviews, selectedPath, approvable),
    );

    /** Approve everything at the selected path, and move on to the next one,
     *  since reading through a list is what this is for. */
    async function approveSelected() {
        if (selectedPath === undefined || approvable === undefined) return;
        const approved = selectedPath;
        const index = currentEntryIndex;
        // Read before approving, which can take this entry out of the list.
        const next = (filteredOptions[index + 1] ?? filteredOptions[index - 1])
            ?.value;
        lastResult = await approveLocaleText(
            activeLocaleString,
            approved,
            approvable,
        );
        if (lastResult.kind !== 'failed') selectedPath = next ?? approved;
    }

    const currentOverride = $derived.by(() => {
        if (currentKey === undefined) return undefined;
        const value = activeLocaleEdits.get(currentKey);
        // A list-valued edit is never selected here — its path is excluded from
        // the string list — so this editor only ever shows a string.
        return typeof value === 'string' ? value : undefined;
    });

    let editedText = $state('');
    $effect(() => {
        editedText = currentOverride ?? currentSourceText;
    });

    /** Persist the contributor's edited text. If it matches the source, drop the
     *  override entry; otherwise upsert it under the currently-targeted cell's key. */
    async function saveEdit(text: string = editedText) {
        if (currentKey === undefined) return true;
        const result = await commitLocaleEdit(
            activeLocaleString,
            currentKey,
            text,
            currentSourceText,
            currentOverride,
        );
        if (result !== undefined) lastResult = result;
        return result?.kind !== 'failed';
    }

    /** What became of the last edit, shown beside the editor's actions. */
    let lastResult = $state<LocaleEditResult | undefined>(undefined);

    /** Discard any in-progress changes and snap the editor back to the saved value
     *  (override if any, otherwise the source). */
    async function cancelEdit() {
        editedText = currentOverride ?? currentSourceText;
    }

    /** Remove the override for the current cell entirely, restoring the source text. */
    async function revertEdit() {
        await saveEdit(currentSourceText);
    }

    /** Within a tuple-typed value, move the editor to a sibling element after
     *  saving the current one. Index is clamped to the tuple bounds. */
    async function moveTupleIndex(next: number) {
        if (arrayLength === 0) return;
        const clamped = Math.max(0, Math.min(arrayLength - 1, next));
        if (clamped === selectedIndex) return;
        // A failed save stays put, so the draft isn't left behind unsaved.
        if (!(await saveEdit())) return;
        manualIndex = clamped;
    }

    const currentEntryIndex = $derived(
        selectedPath === undefined
            ? -1
            : filteredOptions.findIndex((o) => o.value === selectedPath),
    );

    /** Step through the filtered dropdown one entry forward or backward, saving
     *  any pending edit before switching. */
    async function moveEntry(delta: -1 | 1) {
        if (filteredOptions.length === 0) return;
        if (!(await saveEdit())) return;
        // With nothing selected (a filter just dropped the selection), either
        // direction starts at the first match.
        const next =
            currentEntryIndex === -1
                ? 0
                : Math.max(
                      0,
                      Math.min(
                          filteredOptions.length - 1,
                          currentEntryIndex + delta,
                      ),
                  );
        selectedPath = filteredOptions[next]?.value;
    }

    /** Resolve the source text for a single override key by walking the active
     *  locale at that key's path (and tuple index, if any). */
    function sourceTextFor(overrideKey: string): string {
        const { path, index } = parseOverrideKey(overrideKey);
        return resolveLocaleString($locales.getLocale(), path, index);
    }

    /** The tutorials that edits or approvals are in, loaded to find the text
     *  they're about, since it isn't in the locale. */
    const tutorials = new SvelteMap<TutorialMode, Tutorial>();

    /** Every tutorial this batch touches, as one string so that loading them
     *  happens when the set changes and not on every edit. */
    const batchModes = $derived(
        [
            ...new Set(
                [...activeLocaleEdits.keys(), ...(activeReviews?.keys() ?? [])]
                    .map(tutorialModeOf)
                    .filter(isDefined),
            ),
        ].sort(),
    );
    const batchModesKey = $derived(batchModes.join());
    $effect(() => {
        const locale = $locales.getLocale();
        if (batchModesKey === '') return;
        for (const mode of untrack(() => batchModes))
            Locales.getTutorial(locale, mode).then((tutorial) => {
                if (tutorial) tutorials.set(mode, tutorial);
            });
    });

    /** The official text a pending edit replaces: what it was when the edit was
     *  saved, or for an edit older than that record, what it is now. */
    function originalOf(key: string): string {
        const source = activeSources?.get(key);
        if (source !== undefined) return source;
        const mode = tutorialModeOf(key);
        const tutorial = mode === undefined ? undefined : tutorials.get(mode);
        return tutorial === undefined
            ? sourceTextFor(key)
            : (tutorialTextAt(tutorial, key) ?? '');
    }

    /** Edits visible in the submit-section bundle viewer. */
    const bundleItems = $derived.by(() =>
        [...activeLocaleEdits.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, value]) => ({
                key,
                source: originalOf(key),
                // A list reads as words rather than as the array the wire
                // carries, so a contributor can review what they wrote…
                value: Array.isArray(value) ? value.join(', ') : value,
                // …but it is the array that's submitted.
                revision: value,
            })),
    );

    /** Approvals in this batch. */
    const approvals = $derived(
        [...(activeReviews ?? [])]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, text]) => ({ key, text })),
    );

    /** How much there is to submit — what the submit section shows and gates on. */
    const bundleCount = $derived(bundleItems.length + approvals.length);

    // Clear the submit-result notice as soon as the contributor starts a new
    // bundle. What a submission left behind isn't a new one.
    let lastBundleCount = 0;
    $effect(() => {
        const count = bundleCount;
        if (count > lastBundleCount) submitResult = undefined;
        lastBundleCount = count;
    });

    /** Jump from the bundle viewer back to the editor for that entry, and scroll the
     *  workspace area into view so the editor is visible. */
    async function editFromBundle(overrideKey: string) {
        // Guidance isn't in the string-list dropdown; it's edited inline on the
        // About tab, so send guidance edits there instead of the Text tab.
        if (overrideKey === GUIDANCE_PATH) {
            tab = 0;
            return;
        }
        // A term's forms are a whole list, edited on the Glossary tab.
        if (FORMS_PATH.test(overrideKey)) {
            tab = 3;
            return;
        }
        // Tutorial and changelog text is edited on the page that shows it.
        const mode = tutorialModeOf(overrideKey);
        if (mode !== undefined) {
            const tutorial = tutorials.get(mode);
            const place = tutorial && tutorialProgressAt(tutorial, overrideKey);
            if (place) await localeGoto(place.getURL());
            return;
        }
        if (isUpdatesKey(overrideKey)) {
            await localeGoto('/updates');
            return;
        }
        const { path, index } = parseOverrideKey(overrideKey);
        // Switch to the Text tab so the editor is on screen.
        tab = 1;
        // Clear filters so the path is reachable.
        filterQuery = '';
        sectionChoice = 0;
        qualityChoice = 0;
        selectedPath = path;
        // manualIndex is cleared by the path-change effect and then re-applied
        // here; the derived selectedIndex picks it up immediately, no microtask
        // dance required.
        manualIndex = index;
        // Wait for the Text tab to render: there's nothing to scroll to before that.
        await tick();
        // Glide only when motion is on, as Page.svelte does.
        workspaceTop?.scrollIntoView({
            behavior: scrollBehaviorFor($animationFactor),
            block: 'start',
        });
        // Focus the editor so it's clearly in edit mode for the chosen entry.
        (editorView ?? textAreaView ?? textInputView)?.focus({
            preventScroll: true,
        });
    }

    /** Submit the current bundle to the backend. On success, the function opens
     *  a GitHub PR and what it took is cleared from local storage. Edits it left
     *  out, because the official text changed, stay to be looked at again; an
     *  approval it left out was of text that is gone, so there's nothing to keep.
     *  On failure, leave everything as-is so the contributor can retry. */
    async function submitBundle(): Promise<
        | { status: 'success'; prUrl: string; someSkipped: boolean }
        | { status: 'error' | 'limit' | 'skipped' }
    > {
        const functions = await getFunctionsInstance();
        if (functions === undefined) {
            console.error(
                'Firebase Functions not initialized; cannot submit bundle.',
            );
            return { status: 'error' };
        }
        const submitLocalizationBundle = httpsCallable<
            {
                locale: string;
                description: string;
                edits: Record<string, string | string[]>;
                sources: Record<string, string>;
                reviews: Record<string, string>;
            },
            { prUrl: string; skipped?: string[] }
        >(functions, 'submitLocalizationBundle');

        const edits: Record<string, string | string[]> = {};
        const sources: Record<string, string> = {};
        for (const { key, source, revision } of bundleItems) {
            edits[key] = revision;
            if (source !== '') sources[key] = source;
        }
        const reviews = Object.fromEntries(
            approvals.map(({ key, text }) => [key, text]),
        );
        let prUrl: string;
        let skipped: Set<string>;
        try {
            const response = await submitLocalizationBundle({
                locale: toLocaleString($locales.getLocale()),
                description: bundleDescription,
                edits,
                sources,
                reviews,
            });
            prUrl = response.data.prUrl;
            skipped = new Set(response.data.skipped ?? []);
        } catch (e) {
            if (e instanceof FirebaseError && e.code === 'functions/aborted')
                return { status: 'skipped' };
            // The day's allowance of submissions is spent, which waiting
            // fixes and trying again does not.
            if (
                e instanceof FirebaseError &&
                e.code === 'functions/resource-exhausted'
            )
                return { status: 'limit' };
            console.error('Localization submit failed', e);
            return { status: 'error' };
        }
        for (const key of Object.keys(edits))
            if (!skipped.has(key))
                await deleteLocaleEdit(activeLocaleString, key);
        for (const key of Object.keys(reviews))
            await unapproveLocaleText(activeLocaleString, key);
        bundleDescription = '';
        return {
            status: 'success',
            prUrl,
            someSkipped: Object.keys(edits).some((key) => skipped.has(key)),
        };
    }

    /** True while a submission is in flight. Sending takes a while (the server
     *  reviews the edits before opening the pull request), and a second press
     *  in that time used to send the same edits again (#1586). */
    let submitting = $state(false);

    const announce = getAnnouncer();

    /** Say a submission's progress aloud, in the primary locale. */
    function announceSubmit(
        kind: 'locale-edit' | 'ignored',
        text: LocaleTextAccessor,
    ) {
        if (announce && $announce)
            $announce(
                kind,
                $locales.getLanguages()[0],
                $locales.getPrimaryPlainText(text),
            );
    }

    /** Runs `submitBundle` once, however many times it's pressed, and surfaces
     *  the result (or 'error' on a thrown exception). Captures the returned PR
     *  URL so the success message can link to it. */
    async function handleSubmit() {
        if (submitting) return;
        submitting = true;
        submitResult = undefined;
        someSkipped = false;
        announceSubmit('locale-edit', (l) => l.ui.page.localize.submitting);
        try {
            const outcome = await submitBundle();
            submitResult = outcome.status;
            submittedPrUrl =
                outcome.status === 'success' ? outcome.prUrl : undefined;
            someSkipped =
                outcome.status === 'skipped' ||
                (outcome.status === 'success' && outcome.someSkipped);
        } catch {
            submitResult = 'error';
            submittedPrUrl = undefined;
        } finally {
            submitting = false;
        }
        if (submitResult === 'success')
            announceSubmit(
                'locale-edit',
                (l) => l.ui.page.localize.submitSuccess,
            );
        else if (submitResult === 'error')
            announceSubmit('ignored', (l) => l.ui.page.localize.submitError);
        else if (submitResult === 'limit')
            announceSubmit('ignored', (l) => l.ui.page.login.error.dailyLimit);
        if (someSkipped)
            announceSubmit('ignored', (l) => l.ui.page.localize.skipped);
    }

    /** Whether the form has what a submission needs. */
    let submittable = $derived(
        bundleDescription.trim().length > 0 && notSpamConfirmed,
    );

    /** Keep bundleViewIndex within bounds whenever the bundle changes (e.g., after a revert). */
    $effect(() => {
        if (bundleItems.length === 0) {
            bundleViewIndex = 0;
        } else if (bundleViewIndex >= bundleItems.length) {
            bundleViewIndex = bundleItems.length - 1;
        }
    });

    const currentBundleItem = $derived(bundleItems[bundleViewIndex]);

    /** Static dropdown options for the emotion editor — one per declared emotion. */
    const emotionOptions: { value: string; label: string }[] = Object.values(
        Emotion,
    ).map((e) => ({ value: e, label: e }));
</script>

<Title text={(l) => l.ui.page.localize.header} />

<Writing>
    <PageHeader header={(l) => l.ui.page.localize.header} />

    {#if $user === undefined}
        <Spinning></Spinning>
    {:else if !isAuthenticated($user)}
        <Notice text={(l) => l.ui.page.localize.requireLogin} />
    {:else}
        <!-- One flex column so the tab bar and whichever tab is showing are
             spaced uniformly, regardless of what each tab's first element is. -->
        <div class="tabs">
            <Tabbed
                tabs={(l) => l.ui.page.localize.tabs}
                choice={tab}
                select={(c) => (tab = c)}
                icons={['📖', '✍️', '🔤', '📚', '📤']}
                annotations={[
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    bundleCount > 0 ? String(bundleCount) : undefined,
                ]}
                wrap
            >
                {#snippet children()}
                    {#if tab === 0}
                        <MarkupHTMLView
                            markup={(l) => l.ui.page.localize.description}
                        />
                        <section class="guidance">
                            <h2
                                ><LocalizedText
                                    path={(l) => l.ui.localize.guidance}
                                /></h2
                            >
                            <!-- Rendered via the locale accessor so it gets the same
                     localization highlight and inline editing as every other
                     markup string (edits save to `.guidance` and land in the
                     submit bundle), rather than a bespoke edit button. -->
                            <MarkupHTMLView
                                markup={(l) => l.guidance}
                                placeholder={(l) => l.ui.localize.guidanceEmpty}
                            />
                        </section>
                    {/if}

                    {#if tab === 2}
                        <TermsEditor />
                    {/if}

                    {#if tab === 3}
                        <GlossaryFormsEditor />
                    {/if}

                    {#if tab === 1}
                        <section class="workspace" bind:this={workspaceTop}>
                            <h2>
                                <LocalizedText
                                    path={(l) =>
                                        l.ui.page.localize.workspaceHeader}
                                />
                                <span class="header-count"
                                    >({MACHINE_TRANSLATED_SYMBOL}
                                    {totalWorkCount})</span
                                >
                            </h2>
                            <div class="stack filters">
                                <TextField
                                    id="localize-filter"
                                    description={(l) =>
                                        l.ui.localize.field.filter.description}
                                    placeholder={(l) =>
                                        l.ui.localize.field.filter.placeholder}
                                    noTipBadge
                                    bind:text={filterQuery}
                                />
                                <!-- Top filter: all strings vs only the unwritten / machine-translated ones. -->
                                <Mode
                                    modes={(l) =>
                                        l.ui.page.localize.qualityMode}
                                    choice={qualityChoice}
                                    select={(c) => {
                                        qualityChoice = c;
                                        queueMicrotask(() => {
                                            selectedPath =
                                                filteredOptions[0]?.value;
                                        });
                                    }}
                                    annotations={qualityAnnotations}
                                />
                                <Mode
                                    modes={(l) =>
                                        l.ui.page.localize.sectionMode}
                                    choice={sectionChoice}
                                    select={(c) => {
                                        sectionChoice = c;
                                        queueMicrotask(() => {
                                            selectedPath =
                                                filteredOptions[0]?.value;
                                        });
                                    }}
                                    annotations={sectionAnnotations}
                                    wrap
                                />
                            </div>

                            {#if filteredOptions.length === 0}
                                <Notice
                                    text={(l) => l.ui.page.localize.empty}
                                />
                            {:else}
                                <!-- Entry navigation lives ABOVE the dropdown so its position is
                 stable across edits (the editor below grows/shrinks freely),
                 making repeat-click navigation easier. -->
                                <div class="control-row entry-nav">
                                    <Button
                                        tip={(l) =>
                                            l.ui.page.localize.prevEntry}
                                        active={currentEntryIndex > 0}
                                        action={() => moveEntry(-1)}
                                        background>←</Button
                                    >
                                    <span class="entry-indicator"
                                        >{currentEntryIndex === -1
                                            ? '—'
                                            : currentEntryIndex + 1} / {filteredOptions.length}</span
                                    >
                                    <Button
                                        tip={(l) =>
                                            l.ui.page.localize.nextEntry}
                                        active={currentEntryIndex <
                                            filteredOptions.length - 1}
                                        action={() => moveEntry(1)}
                                        background>→</Button
                                    >
                                </div>
                                <Options
                                    value={selectedPath}
                                    label={(l) => l.ui.localize.strings}
                                    options={dropdownOptions}
                                    change={(val) => (selectedPath = val)}
                                    width="100%"
                                >
                                    {#snippet item(option, localized)}
                                        {@const description =
                                            typeof option.description ===
                                            'string'
                                                ? option.description
                                                : undefined}
                                        {@const typePrefix =
                                            editorTypePrefix[
                                                getEditorType(description) ??
                                                    'plain'
                                            ] ?? ''}
                                        {@const pair = allPaths.find(
                                            (p) =>
                                                p.toString() === option.value,
                                        )}
                                        {@const mt = pair
                                            ? isMT(pair) && needsWork(pair)
                                            : false}
                                        <span class="option-item">
                                            <span class="option-label"
                                                >{typePrefix}{mt
                                                    ? ' ' +
                                                      MACHINE_TRANSLATED_SYMBOL
                                                    : ''}
                                                {@render localized(
                                                    option.label,
                                                )}</span
                                            >
                                            {#if description}
                                                <Note>{description}</Note>
                                            {/if}
                                        </span>
                                    {/snippet}
                                </Options>

                                {#if selectedPath !== undefined}
                                    {#if currentEnglishText !== '' && !editingSourceLocale}
                                        <div class="english-reference">
                                            <h3>
                                                <LocalizedText
                                                    path={(l) =>
                                                        l.ui.localize.reference}
                                                />
                                            </h3>
                                            <p>{currentEnglishText}</p>
                                        </div>
                                    {/if}
                                    {#if arrayLength > 1}
                                        <div class="control-row tuple-nav">
                                            <Button
                                                tip={(l) =>
                                                    l.ui.localize.button.prev}
                                                active={(selectedIndex ?? 0) >
                                                    0}
                                                action={() =>
                                                    moveTupleIndex(
                                                        (selectedIndex ?? 0) -
                                                            1,
                                                    )}
                                                background>←</Button
                                            >
                                            <span class="index-indicator"
                                                >{(selectedIndex ?? 0) + 1} / {arrayLength}</span
                                            >
                                            <Button
                                                tip={(l) =>
                                                    l.ui.localize.button.next}
                                                active={(selectedIndex ?? 0) <
                                                    arrayLength - 1}
                                                action={() =>
                                                    moveTupleIndex(
                                                        (selectedIndex ?? 0) +
                                                            1,
                                                    )}
                                                background>→</Button
                                            >
                                        </div>
                                    {/if}
                                    {#if editorType === 'plain'}
                                        <TextField
                                            id="localize-mt-field"
                                            description={(l) =>
                                                l.ui.localize.field.plain
                                                    .description}
                                            placeholder={(l) =>
                                                l.ui.localize.field.plain
                                                    .placeholder}
                                            noTipBadge
                                            bind:text={editedText}
                                            bind:view={textInputView}
                                            fill
                                        />
                                    {:else if editorType === 'formatted'}
                                        <FormattedEditor
                                            id="localize-mt-field"
                                            description={(l) =>
                                                l.ui.localize.field.formatted
                                                    .description}
                                            placeholder={(l) =>
                                                l.ui.localize.field.formatted
                                                    .placeholder}
                                            rich
                                            bind:this={formattedEditor}
                                            bind:text={editedText}
                                            bind:view={textAreaView}
                                        />
                                    {:else if editorType === 'name'}
                                        <TextField
                                            id="localize-mt-field"
                                            description={(l) =>
                                                l.ui.localize.field.name
                                                    .description}
                                            placeholder={(l) =>
                                                l.ui.localize.field.name
                                                    .placeholder}
                                            validator={(text) =>
                                                isName(text) || text === ''
                                                    ? true
                                                    : (l) =>
                                                          l.ui.localize
                                                              .invalidName}
                                            noTipBadge
                                            bind:text={editedText}
                                            bind:view={textInputView}
                                            fill
                                        />
                                    {:else if editorType === 'emotion'}
                                        <Options
                                            value={editedText}
                                            label={(l) => l.ui.localize.emotion}
                                            options={emotionOptions}
                                            change={(val) => {
                                                editedText = val ?? '';
                                            }}
                                        />
                                    {/if}
                                    <TemplateInputsPanel
                                        path={selectedPath}
                                        text={editedText}
                                        view={editorType === 'formatted'
                                            ? undefined
                                            : editorView}
                                        insert={editorType === 'formatted'
                                            ? (insertion) =>
                                                  formattedEditor?.insert(
                                                      insertion,
                                                  )
                                            : undefined}
                                        oninsert={(next) => {
                                            editedText = next;
                                        }}
                                    />
                                    {#if singletonWords.length > 0}
                                        <Notice>
                                            <p>
                                                <LocalizedText
                                                    path={(l) =>
                                                        l.ui.page.localize
                                                            .singletonWordsWarning}
                                                />
                                            </p>
                                            <p class="singleton-words"
                                                >{singletonWords.join(', ')}</p
                                            >
                                        </Notice>
                                    {/if}
                                    <LocalizationQuality
                                        text={editedText}
                                        localeKey={currentKey ?? selectedPath}
                                        onfix={(suggestion) =>
                                            (editedText = suggestion)}
                                    />
                                    <div class="control-row editor-actions">
                                        <Button
                                            tip={templateInputsClean
                                                ? (l) =>
                                                      l.ui.localize.button
                                                          .submit
                                                : (l) =>
                                                      l.ui.localize.inputs
                                                          .submitBlocked}
                                            active={templateInputsClean &&
                                                editedText !==
                                                    (currentOverride ??
                                                        currentSourceText)}
                                            action={() => saveEdit()}
                                            label={(l) =>
                                                l.ui.localize.button.submit}
                                            icon={CONFIRM_SYMBOL}
                                            background
                                        />
                                        {#if approvable !== undefined && !selectedApproved}
                                            <Button
                                                tip={(l) =>
                                                    l.ui.localize.button
                                                        .approveTip}
                                                active={editedText ===
                                                    (currentOverride ??
                                                        currentSourceText)}
                                                action={approveSelected}
                                                label={(l) =>
                                                    l.ui.localize.button
                                                        .approve}
                                                icon={APPROVE_SYMBOL}
                                                background
                                            />
                                        {/if}
                                        <Button
                                            tip={(l) =>
                                                l.ui.localize.button.cancel}
                                            active={editedText !==
                                                (currentOverride ??
                                                    currentSourceText)}
                                            action={cancelEdit}
                                            label={(l) =>
                                                l.ui.localize.button.cancel}
                                            icon={CANCEL_SYMBOL}
                                            background
                                        />
                                        {#if currentOverride !== undefined}
                                            <Button
                                                tip={(l) =>
                                                    l.ui.localize.button.revert}
                                                action={revertEdit}
                                                label={(l) =>
                                                    l.ui.localize.button.revert}
                                                icon={REVERT_SYMBOL}
                                                background
                                            />
                                        {/if}
                                        {#if lastResult}<LocaleEditStatus
                                                result={lastResult}
                                            />{/if}
                                    </div>
                                {/if}
                            {/if}
                            <div class="control-row to-submit">
                                <Button
                                    tip={(l) => l.ui.page.localize.toSubmit}
                                    action={() => {
                                        tab = 4;
                                    }}
                                    background
                                    ><LocalizedText
                                        path={(l) =>
                                            l.ui.page.localize.toSubmit}
                                    />{#if bundleCount > 0}
                                        <Note>{bundleCount}</Note>{/if}</Button
                                >
                            </div>
                        </section>
                    {/if}

                    {#if tab === 4}
                        <section class="submit">
                            <h2>
                                <LocalizedText
                                    path={(l) =>
                                        l.ui.page.localize.submitHeader}
                                />
                                {#if bundleCount > 0}
                                    <span class="header-count"
                                        >({bundleCount})</span
                                    >
                                {/if}
                            </h2>
                            <MarkupHTMLView
                                markup={(l) => l.ui.page.localize.submitPrompt}
                            />
                            <MarkupHTMLView
                                markup={[
                                    (l) => l.ui.page.localize.oneLocaleNote,
                                    { locale: activeLocaleString },
                                ]}
                            />

                            {#if submitResult === 'success'}
                                <Notice>
                                    <p>
                                        <LocalizedText
                                            path={(l) =>
                                                l.ui.page.localize
                                                    .submitSuccess}
                                        />
                                    </p>
                                    {#if submittedPrUrl !== undefined && isExternalURL(submittedPrUrl)}
                                        <p>
                                            <Link
                                                to={submittedPrUrl}
                                                external
                                                label={(l) =>
                                                    l.ui.page.localize.viewPR}
                                            />
                                        </p>
                                    {/if}
                                </Notice>
                            {/if}

                            {#if someSkipped}
                                <Notice
                                    text={(l) => l.ui.page.localize.skipped}
                                />
                            {/if}

                            {#if bundleCount > 0}
                                {#if currentBundleItem}
                                    <h3>
                                        <LocalizedText
                                            path={(l) =>
                                                l.ui.page.localize
                                                    .bundleSummary}
                                        />
                                        <span class="header-count"
                                            >({bundleItems.length})</span
                                        >
                                    </h3>

                                    {@const tipText = $locales.getPlainText(
                                        (l) => l.ui.page.localize.editEntry,
                                    )}
                                    <div class="bundle-viewer">
                                        <button
                                            type="button"
                                            class="bundle-item"
                                            title={tipText}
                                            onclick={() =>
                                                editFromBundle(
                                                    currentBundleItem.key,
                                                )}
                                        >
                                            <code class="bundle-key"
                                                >{currentBundleItem.key}</code
                                            >
                                            <div class="bundle-texts">
                                                <div class="bundle-source"
                                                    >{currentBundleItem.source}</div
                                                >
                                                <div class="bundle-arrow">→</div
                                                >
                                                <div class="bundle-value"
                                                    >{currentBundleItem.value}</div
                                                >
                                            </div>
                                        </button>
                                        <div class="bundle-nav">
                                            <Button
                                                tip={(l) =>
                                                    l.ui.page.localize
                                                        .prevBundleItem}
                                                active={bundleViewIndex > 0}
                                                action={() => {
                                                    bundleViewIndex =
                                                        bundleViewIndex - 1;
                                                }}
                                                background>←</Button
                                            >
                                            <span class="entry-indicator"
                                                >{bundleViewIndex + 1} / {bundleItems.length}</span
                                            >
                                            <Button
                                                tip={(l) =>
                                                    l.ui.page.localize
                                                        .nextBundleItem}
                                                active={bundleViewIndex <
                                                    bundleItems.length - 1}
                                                action={() => {
                                                    bundleViewIndex =
                                                        bundleViewIndex + 1;
                                                }}
                                                background>→</Button
                                            >
                                            <Button
                                                tip={(l) =>
                                                    l.ui.page.localize
                                                        .revertEntry}
                                                action={() =>
                                                    deleteLocaleEdit(
                                                        activeLocaleString,
                                                        currentBundleItem.key,
                                                    )}
                                                background
                                                >{REVERT_SYMBOL}</Button
                                            >
                                        </div>
                                    </div>
                                {/if}

                                {#if approvals.length > 0}
                                    <h3>
                                        <LocalizedText
                                            path={(l) =>
                                                l.ui.page.localize
                                                    .approvedSummary}
                                        />
                                        <span class="header-count"
                                            >({approvals.length})</span
                                        >
                                    </h3>
                                    <ul class="approvals">
                                        {#each approvals as { key, text } (key)}
                                            <li>
                                                <Button
                                                    tip={(l) =>
                                                        l.ui.page.localize
                                                            .unapprove}
                                                    action={() =>
                                                        unapproveLocaleText(
                                                            activeLocaleString,
                                                            key,
                                                        )}
                                                    background
                                                    >{REVERT_SYMBOL}</Button
                                                >
                                                <span class="approval"
                                                    ><code class="bundle-key"
                                                        >{key}</code
                                                    >
                                                    <span class="approval-text"
                                                        >{text}</span
                                                    ></span
                                                >
                                            </li>
                                        {/each}
                                    </ul>
                                {/if}

                                <div class="describe">
                                    <p class="field-label">
                                        <LocalizedText
                                            path={(l) =>
                                                l.ui.page.localize
                                                    .descriptionField
                                                    .description}
                                        />
                                    </p>
                                    <TextBox
                                        id="localize-bundle-description"
                                        description={(l) =>
                                            l.ui.page.localize.descriptionField
                                                .description}
                                        placeholder={(l) =>
                                            l.ui.page.localize.descriptionField
                                                .placeholder}
                                        noTipBadge
                                        bind:text={bundleDescription}
                                    />
                                </div>

                                <div class="spam-check">
                                    <Checkbox
                                        id="localize-not-spam"
                                        label={(l) =>
                                            l.ui.page.localize.notSpamLabel}
                                        bind:on={notSpamConfirmed}
                                    />
                                    <label for="localize-not-spam">
                                        <LocalizedText
                                            path={(l) =>
                                                l.ui.page.localize.notSpamLabel}
                                        />
                                    </label>
                                </div>
                                <Note>
                                    <LocalizedText
                                        path={(l) =>
                                            l.ui.page.localize.notSpamNote}
                                    />
                                </Note>

                                <div class="control-row submit-actions">
                                    <Button
                                        tip={(l) =>
                                            l.ui.page.localize.submit
                                                .description}
                                        label={(l) =>
                                            l.ui.page.localize.submit.prompt}
                                        icon={CONFIRM_SYMBOL}
                                        action={handleSubmit}
                                        active={submittable && !submitting}
                                        loading={submitting}
                                        background="salient"
                                    />
                                    {#if submitting}
                                        <Note>
                                            <LocalizedText
                                                path={(l) =>
                                                    l.ui.page.localize
                                                        .submitting}
                                            />
                                        </Note>
                                    {:else if !submittable}
                                        <Note>
                                            <LocalizedText
                                                path={(l) =>
                                                    l.ui.page.localize
                                                        .submitBlocked}
                                            />
                                        </Note>
                                    {/if}
                                </div>
                                {#if submitResult === 'error'}
                                    <Notice
                                        text={(l) =>
                                            l.ui.page.localize.submitError}
                                    />
                                {:else if submitResult === 'limit'}
                                    <Notice
                                        text={(l) =>
                                            l.ui.page.login.error.dailyLimit}
                                    />
                                {/if}

                                <div class="discard">
                                    <ConfirmButton
                                        tip={(l) =>
                                            l.ui.page.localize.clear
                                                .description}
                                        label={(l) =>
                                            l.ui.page.localize.clear
                                                .description}
                                        prompt={(l) =>
                                            l.ui.page.localize.clear.prompt}
                                        action={() =>
                                            deleteAllLocaleEdits(
                                                activeLocaleString,
                                            )}
                                        background
                                        icon={CANCEL_SYMBOL}
                                    />
                                </div>
                            {:else if submitResult === undefined}
                                <Note>
                                    <LocalizedText
                                        path={(l) =>
                                            l.ui.page.localize.submitEmpty}
                                    />
                                </Note>
                            {/if}
                        </section>
                    {/if}
                {/snippet}
            </Tabbed>
        </div>
    {/if}
</Writing>

<style>
    /* Widen the tab panel's internal gap, so the space between the blocks on a
       tab (and below the tab bar) keeps this page's roomier rhythm. */
    .tabs {
        --tabbed-panel-gap: var(--wordplay-spacing-triple);
    }

    section {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-double);
    }

    /* Approvals can run to hundreds, so they scroll rather than push the form
       away. */
    .approvals {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-half);
        max-block-size: 50dvh;
        overflow-y: auto;
        margin: 0;
        padding: 0;
        list-style: none;
    }

    .approvals li {
        display: flex;
        flex-direction: row;
        align-items: flex-start;
        gap: var(--wordplay-spacing);
    }

    .approval {
        display: flex;
        flex-direction: column;
        min-inline-size: 0;
        overflow-wrap: anywhere;
    }

    .approval-text {
        display: -webkit-box;
        line-clamp: 2;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }

    /* Anti-spam confirmation row: checkbox + its accompanying label. */
    .spam-check {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--wordplay-spacing);
    }

    /* The batch description: its label above, and the box the full width. */
    .describe {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-half);
    }

    .field-label {
        font-weight: bold;
    }

    /* The description is required, so it is drawn as a box a first-time
       contributor can find, not the usual leading rule (#1583). */
    .describe :global(textarea) {
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        border-radius: var(--wordplay-border-radius);
        padding: var(--wordplay-spacing-half) var(--wordplay-spacing);
        min-block-size: 3lh;
    }

    .describe :global(textarea:focus) {
        border-color: var(--wordplay-focus-color);
    }

    /* The discard label is long, so it wraps on a narrow screen. */
    .discard :global(button) {
        white-space: normal;
    }

    /* The note beside Submit says why it can't be pressed, or that it's sending. */
    .submit-actions {
        align-items: center;
    }

    /* Discarding every edit is set apart from sending them, so neither is
       pressed for the other. */
    .discard {
        margin-block-start: var(--wordplay-spacing-double);
        padding-block-start: var(--wordplay-spacing);
        border-block-start: var(--wordplay-border-width) solid
            var(--wordplay-border-color);
    }

    .guidance {
        gap: var(--wordplay-spacing);
    }

    .english-reference {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-half);
    }

    .english-reference h3 {
        font-size: var(--wordplay-small-font-size);
        color: var(--wordplay-inactive-color);
        margin: 0;
    }

    .english-reference p {
        margin: 0;
    }

    .singleton-words {
        font-family: var(--wordplay-code-font);
        margin-block-start: var(--wordplay-spacing-half);
    }

    h2 {
        margin: 0;
        display: flex;
        flex-direction: row;
        align-items: baseline;
        flex-wrap: wrap;
        gap: var(--wordplay-spacing-half);
    }

    h3 {
        font-size: min(4vw, 14pt);
        margin: 0;
        display: flex;
        flex-direction: row;
        align-items: baseline;
        gap: var(--wordplay-spacing);
    }

    /* app.html bolds every h3 but a section's first, which would make the two
       lists of one batch look unequal. */
    section h3 {
        font-weight: normal;
    }

    .header-count {
        font-size: var(--wordplay-small-font-size);
        font-weight: normal;
        font-variant-numeric: tabular-nums;
        color: var(--wordplay-inactive-color);
    }
    .option-item {
        display: flex;
        flex-direction: column;
        color: var(--wordplay-foreground);
    }
    .entry-indicator,
    .index-indicator {
        font-size: var(--wordplay-small-font-size);
        color: var(--wordplay-inactive-color);
        white-space: nowrap;
        min-width: 3em;
        text-align: center;
        font-variant-numeric: tabular-nums;
    }

    .bundle-viewer {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-half);
    }

    /* The bundle item itself is one big button: clicking anywhere on it jumps
       back to the editor and scrolls the workspace into view. */
    .bundle-item {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-half);
        padding: var(--wordplay-spacing-half);
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        border-radius: var(--wordplay-border-radius);
        background: var(--wordplay-background);
        color: inherit;
        font: inherit;
        text-align: start;
        cursor: pointer;
    }

    .bundle-item:hover,
    .bundle-item:focus-visible {
        background: var(--wordplay-hover);
        /* Text and links on the gold, per --wordplay-hover-text in app.html:
           --wordplay-foreground is white in dark mode and measures 3.58:1 here,
           and the old --color-white link override measured 3.01:1 in light
           (#1216). The orange underline is what still marks a link. */
        color: var(--wordplay-hover-text);
        --wordplay-link-color: currentColor;
        --wordplay-link-underline-color: var(--color-orange);
        outline: none;
    }

    .bundle-key {
        font-family: var(--wordplay-code-font);
        font-size: var(--wordplay-small-font-size);
        word-break: break-all;
    }

    .bundle-nav {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--wordplay-spacing);
    }

    .bundle-texts {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
        gap: var(--wordplay-spacing);
        align-items: baseline;
        /* Changelog text is full of long links. */
        overflow-wrap: anywhere;
    }

    /* Two columns of a phone's width break words in half. */
    @media (max-width: 600px) {
        .bundle-texts {
            grid-template-columns: minmax(0, 1fr);
        }
    }

    .bundle-source {
        color: var(--wordplay-inactive-color);
        text-decoration: line-through;
    }

    .bundle-arrow {
        color: var(--wordplay-inactive-color);
    }

    .bundle-value {
        color: var(--wordplay-foreground);
    }
</style>
