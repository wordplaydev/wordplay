<!-- Represents some text defined in the locale. -->
<script module lang="ts">
    let idCounter = 0;
</script>

<script lang="ts">
    import LocallyRevisedAnnotation from '#components/app/LocallyRevisedAnnotation.svelte';
    import MachineTranslatedAnnotation from '#components/app/MachineTranslatedAnnotation.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import { accessorToLocalePath } from '#components/localization/accessorToLocalePath.ts';
    import {
        getLinkLocalize,
        type LocalizablePath,
        getLocalizing,
    } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import TextField from '#components/widgets/TextField.svelte';
    import { locales } from '#db/Database.ts';
    import {
        approveLocaleText,
        commitLocaleEdit,
        isApprovable,
        isApproved,
        localeEdits,
        localeReviews,
        type LocaleEditResult,
    } from '#db/locales/LocalizationDexie.ts';
    import type LocaleText from '#locale/LocaleText.ts';
    import {
        isMachineTranslated,
        isUnwritten,
        toLocaleString,
    } from '#locale/LocaleText.ts';
    import { withoutAnnotations } from '#locale/withoutAnnotations.ts';
    import {
        APPROVE_SYMBOL,
        CANCEL_SYMBOL,
        CONFIRM_SYMBOL,
        EDIT_SYMBOL,
        REVERT_SYMBOL,
        TOOLTIP_SYMBOL,
    } from '#parser/Symbols.ts';
    import { tick } from 'svelte';

    interface Props {
        /** A property-access accessor on the locale tree. It may compose and branch — the
         *  path is recovered by running it against a recorder, not by reading its source —
         *  but it must *return* a place in the tree rather than a value computed from one,
         *  or no editor is offered. May resolve to any subtree; use `extras` to navigate the
         *  rest of the way to a string.
         *
         *  Optional only because tutorial-text usage may supply `overrideKey` +
         *  `sourceText` instead, which bypasses locale-tree path resolution. */
        path?: LocalizablePath;
        markup?: boolean;
        /** Trailing path segments applied after `path` resolves. Used to address a sub-field
         *  (string) or an element of a fixed-length tuple (e.g., ['labels', 0]). */
        extras?: (string | number)[];
        /** When true, the salient button renders a 💭 tooltip icon instead of the resolved
         *  text. Use for tip-only editors (e.g., a tip on an icon-only button or unlabeled control)
         *  so the visible affordance signals "edit this tip" rather than displaying the tip text. */
        tipIcon?: boolean;
        /** Which block-start corner of the enclosing control a `tipIcon` badge pins to.
         *  Controls with two tips (a Toggle's or Switch's on and off states) put one on
         *  each side; everything else uses the default inline-end corner. The enclosing
         *  control must be a positioned box for this to anchor to it. */
        tipCorner?: 'start' | 'end';
        /** Called when the inline editor opens or closes. Parents that render a pair of
         *  LocalizedTexts (e.g., a Button with both a label and a tip) can use this to hide
         *  the sibling while one is being edited. */
        onEditingChange?: (editing: boolean) => void;
        /** Storage key for an override, used in place of a parsed `path`. Pass this for
         *  text that doesn't live in the regular locale tree — e.g., tutorial titles. The
         *  override is read from / written to `LocalizationDexie` under this key. */
        overrideKey?: string;
        /** The current source text used when `overrideKey` is provided. Acts as the
         *  initial editor value and the "no-override" fallback for display. */
        sourceText?: string;
        /** Render only the edit affordance (button + inline field in edit mode),
         *  not the text itself. Use this when the parent already renders the text
         *  (e.g., a `<Link>` wrapping the same string in an anchor) and just needs
         *  a sibling control to open the localizer. */
        editOnly?: boolean;
    }

    let {
        path,
        markup = false,
        extras = [],
        tipIcon = false,
        tipCorner = 'end',
        onEditingChange,
        overrideKey,
        sourceText,
        editOnly = false,
    }: Props = $props();

    const fieldId = `localize-field-${idCounter++}`;

    function walk(root: unknown, segments: (string | number)[]): unknown {
        let node: unknown = root;
        for (const seg of segments) {
            if (typeof node !== 'object' || node === null) return undefined;
            node = Reflect.get(node, seg);
        }
        return node;
    }

    function resolveString(
        accessor: (locale: LocaleText) => unknown,
        segments: (string | number)[],
    ): string {
        const value = walk($locales.getWithAnnotations(accessor), segments);
        return typeof value === 'string' ? value : '';
    }

    // The text this slot represents (path + extras → string), or the provided
    // sourceText when the caller is using the overrideKey API.
    const text = $derived(
        overrideKey !== undefined
            ? (sourceText ?? '')
            : path !== undefined
              ? resolveString(path, extras)
              : '',
    );
    // The language the primary text is actually in, when that isn't the
    // primary locale's: a string not yet translated shows another locale's
    // text, and a screen reader should read it in that language's voice (#111).
    const shownLanguage = $derived(
        path !== undefined && overrideKey === undefined
            ? $locales.getLanguageAttributes(path)
            : undefined,
    );
    const isMT = $derived(isMachineTranslated(text));
    const withoutAnnotationsText = $derived(withoutAnnotations(text));
    // Display-only: `$term` word-list references expanded. Kept separate from
    // `withoutAnnotationsText`, which seeds the editor and is the override-vs-
    // default baseline — substituting there would corrupt saved edits.
    const displayText = $derived($locales.resolveTerms(withoutAnnotationsText));

    // Echo this text in each additional chosen locale (rendered smaller and dimmed after
    // the primary). Only for accessor-driven text; skips locales where the string is
    // unwritten or duplicates the primary. Empty for the common single-locale case.
    const secondaryEntries = $derived.by(() => {
        if (path === undefined || overrideKey !== undefined) return [];
        const entries: {
            language: string;
            direction: 'ltr' | 'rtl';
            text: string;
        }[] = [];
        const seen = new Set([withoutAnnotationsText]);
        for (const view of $locales.getSecondaryLocaleViews()) {
            const raw = walk(view.getWithAnnotations(path), extras);
            if (typeof raw !== 'string' || isUnwritten(raw)) continue;
            const plain = withoutAnnotations(raw);
            if (plain.length === 0 || seen.has(plain)) continue;
            seen.add(plain);
            entries.push({
                language: view.getLocale().language,
                direction: view.getDirection(),
                // markup sub-case keeps annotations for MarkupHTMLView to strip
                // and expand terms itself; the plain echo expands terms here in
                // the secondary locale's own word list.
                text: markup ? raw : view.resolveTerms(plain),
            });
        }
        return entries;
    });

    let localizing = getLocalizing();
    let editing = $state(false);
    let editedText = $state('');
    let fieldView = $state<HTMLInputElement | undefined>(undefined);
    let cancelled = false;

    // If we're rendered inside a <Link>, hand our path up so the link can render
    // an edit affordance beside the anchor. We then render as plain text inside
    // the anchor (keeping the link clickable). `editOnly` callers are the Link
    // itself rendering the affordance, so they skip the registration.
    const linkLocalize = getLinkLocalize();
    $effect(() => {
        if (editOnly || linkLocalize === undefined) return;
        linkLocalize.register(path);
        return () => linkLocalize.register(undefined);
    });

    // Notify parents whenever editing state flips, so they can hide a sibling LocalizedText.
    $effect(() => {
        onEditingChange?.(editing);
    });

    /** Effective storage key for the override: caller-supplied `overrideKey` wins;
     *  otherwise we parse it from the accessor + extras. Undefined means this text has no
     *  place in the locale tree to save to, and the edit affordance is not rendered at all —
     *  `commitEdit` used to return early on that, so the button appeared and the edit was
     *  silently thrown away. */
    let storageKey = $derived.by(() => {
        if (overrideKey !== undefined) return overrideKey;
        if (path === undefined) return undefined;
        return accessorToLocalePath(path, ...extras)?.toString();
    });
    const activeLocaleString = $derived(toLocaleString($locales.getLocale()));
    // An edit's value can be a whole list (a glossary term's forms, edited on
    // the localization workspace's Glossary tab); this editor only ever shows
    // one string, and no list-valued path reaches it.
    let override = $derived.by(() => {
        if (storageKey === undefined) return undefined;
        const value = $localeEdits.get(activeLocaleString)?.get(storageKey);
        return typeof value === 'string' ? value : undefined;
    });

    // Asked only in localization mode, since this is on every page.
    const approved = $derived(
        localizing?.on === true &&
            storageKey !== undefined &&
            isApproved(
                $localeReviews.get(activeLocaleString),
                storageKey,
                text,
            ),
    );

    async function approve() {
        if (storageKey === undefined) return;
        lastResult = await approveLocaleText(
            activeLocaleString,
            storageKey,
            text,
        );
        editing = lastResult.kind === 'failed';
    }

    async function startEditing() {
        editedText = override ?? withoutAnnotationsText;
        editing = true;
        await tick();
        fieldView?.focus();
    }

    /** What became of the last edit, shown and announced beside the field. */
    let lastResult = $state<LocaleEditResult | undefined>(undefined);

    async function commitEdit(text: string) {
        if (storageKey === undefined) return;
        const result = await commitLocaleEdit(
            activeLocaleString,
            storageKey,
            text,
            withoutAnnotationsText,
            override,
        );
        if (result === undefined) return;
        lastResult = result;
        // A failed save keeps the draft open, rather than closing as though it had saved.
        if (result.kind === 'failed') {
            editedText = text;
            editing = true;
        }
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === 'Escape') {
            cancelled = true;
            fieldView?.blur();
        } else if (e.key === 'Enter') {
            commitEdit(editedText);
            editing = false;
        }
    }
</script>

<!-- Loaded only once something has been saved, so no page carries it until then. -->
{#snippet status()}{#if lastResult}{#await import('#components/localization/LocaleEditStatus.svelte') then { default: LocaleEditStatus }}<LocaleEditStatus
                result={lastResult}
            />{/await}{/if}{/snippet}

{#snippet editor()}
    <TextField
        id={fieldId}
        description={(l) => l.ui.localize.field.plain.description}
        placeholder={(l) => l.ui.localize.field.plain.placeholder}
        max="6em"
        noTipBadge
        bind:text={editedText}
        bind:view={fieldView}
        focus={() => (localizing.focused = path)}
        blur={() => (localizing.focused = undefined)}
        done={() => {
            if (cancelled) {
                cancelled = false;
            } else {
                commitEdit(editedText);
            }
            editing = false;
        }}
    /><span class="edit-actions"
        ><Button
            tip={(l) => l.ui.localize.button.submit}
            action={() => {
                commitEdit(editedText);
                editing = false;
            }}
            background>{CONFIRM_SYMBOL}</Button
        ><Button
            tip={(l) => l.ui.localize.button.cancel}
            action={() => {
                cancelled = true;
                fieldView?.blur();
            }}
            background>{CANCEL_SYMBOL}</Button
        >{#if override === undefined && !approved && isApprovable(text)}<Button
                tip={(l) => l.ui.localize.button.approveTip}
                action={approve}
                active={editedText === withoutAnnotationsText}
                background
                ><!-- Not a label, which localization mode would turn into an edit button. -->{APPROVE_SYMBOL}
                {$locales.getPrimaryPlainText(
                    (l) => l.ui.localize.button.approve,
                )}</Button
            >{/if}{#if override}<Button
                tip={(l) => l.ui.localize.button.revert}
                action={() => {
                    commitEdit(withoutAnnotationsText);
                    cancelled = true;
                    fieldView?.blur();
                }}
                background>{REVERT_SYMBOL}</Button
            >{/if}</span
    >
{/snippet}

{#if editOnly}
    {#if localizing?.on && storageKey !== undefined}
        {#if editing}
            <span
                class="localized-wrapper editing inline"
                role="none"
                onkeydown={handleKeydown}>{@render editor()}</span
            >
        {:else}
            <Button
                tip={(l) => l.ui.localize.button.edit}
                action={startEditing}
                background="salient"
                size="inherit">{EDIT_SYMBOL}</Button
            >
        {/if}
        {@render status()}
    {/if}
{:else if linkLocalize !== undefined}
    <!-- Inside a Link: render plain text only. The parent Link renders the
         edit affordance beside the anchor so it stays a real hyperlink. -->
    {#if markup}<MarkupHTMLView markup={text}
        ></MarkupHTMLView>{:else}{displayText}{/if}{#if isMT && !approved}<MachineTranslatedAnnotation
        />{/if}
{:else if localizing?.on && storageKey !== undefined}
    <span
        class="localized-wrapper"
        class:tip-badge={tipIcon && !editing}
        class:start={tipIcon && !editing && tipCorner === 'start'}
        class:editing
        role="none"
        onclick={(e) => {
            e.stopPropagation();
            e.preventDefault();
        }}
        onkeydown={handleKeydown}
    >
        {#if editing}
            {@render editor()}
        {:else}
            <Button
                tip={tipIcon
                    ? (l) => l.ui.localize.button.editTip
                    : (l) => l.ui.localize.button.edit}
                action={startEditing}
                background="salient"
                size="inherit"
                >{#if tipIcon}{TOOLTIP_SYMBOL}{:else}{#if override}{EDIT_SYMBOL}{/if}{override ??
                        withoutAnnotationsText}{/if}{#if isMT && !override && !approved}<MachineTranslatedAnnotation
                    />{/if}{#if override}<LocallyRevisedAnnotation
                    />{/if}</Button
            >
        {/if}
        {@render status()}
    </span>
{:else}
    <span class="localized" lang={shownLanguage?.lang} dir={shownLanguage?.dir}
        >{#if markup}<MarkupHTMLView
                markup={text}
                lang={shownLanguage?.lang}
                dir={shownLanguage?.dir}

            ></MarkupHTMLView>{:else}{displayText}{/if}{#if isMT}<MachineTranslatedAnnotation
            />{/if}</span
    >{#each secondaryEntries as entry, i}<span
            class="localized secondary"
            lang={entry.language}
            dir={entry.direction}
            style="font-size: {0.8 ** (i + 1)}em"
            >{#if markup}<MarkupHTMLView
                    markup={entry.text}
                />{:else}{entry.text}{/if}</span
        >{/each}
{/if}

<style>
    .localized-wrapper {
        display: inline;
    }

    /* Echoes of the same text in additional chosen locales: dimmed, and (via inline
       font-size) successively smaller. Slight inline gap so they don't butt against
       the primary or each other. */
    .localized.secondary {
        opacity: 0.7;
        /* scale: an inline gap beside the text it annotates. */
        margin-inline-start: 0.25em;
    }

    /* When the inline editor is open, take a full block-level row of space.
       Becoming block-level (not inline-flex) guarantees the parent widget's height
       grows to fit the editor and its action buttons, instead of overflowing below
       and overlapping the next form field. */
    .localized-wrapper.editing {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--wordplay-spacing-half);
        width: 100%;
        margin-block: var(--wordplay-spacing-half);
    }

    /* `editOnly` callers (e.g., the Link's edit affordance) want the editor to
       sit inline beside the link rather than claim a full row below it. */
    .localized-wrapper.editing.inline {
        display: inline-flex;
        flex-wrap: nowrap;
        width: auto;
        margin-block: 0;
    }

    span.edit-actions {
        display: inline-flex;
        gap: var(--wordplay-spacing);
    }

    .localized-wrapper :global(button) {
        font-weight: inherit;
        max-width: 100%;
        min-width: 0;
        flex-shrink: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        vertical-align: bottom;
    }

    /* Tip-icon badge: a small affordance attached to widgets without a visible
       label. Override Button's widget-sized defaults so the badge fits into
       toolbars, form rows, and inline flows without dominating the layout. */
    /* Pinned to the enclosing control's block-start inline-end corner, overhanging it,
       so turning localization mode on doesn't reflow the page and each badge is
       unambiguously attached to its control. Negative logical insets rather than a
       transform: they mirror on their own in RTL, where a translate would need its sign
       flipped. Only the collapsed badge is pinned — the editor falls back to flow, since
       a pinned field would be unusably small. */
    .localized-wrapper.tip-badge {
        display: inline-flex;
        vertical-align: middle;
        position: absolute;
        /* scale: pins the badge by its own type size; see above for why these are insets rather than a transform. */
        inset-block-start: -0.5em;
        inset-inline-end: -0.5em;
        z-index: 1;
    }

    .localized-wrapper.tip-badge.start {
        inset-inline-end: auto;
        /* scale: pins the badge by its own type size. */
        inset-inline-start: -0.5em;
    }

    .localized-wrapper.tip-badge :global(button) {
        font-size: var(--wordplay-small-font-size);
        line-height: 1;
        min-height: 0;
        min-width: 0;
        padding: 0 var(--wordplay-spacing-half);
        vertical-align: middle;
    }
</style>
