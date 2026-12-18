<script lang="ts">
    import { isStringArray } from '#util/guards.ts';
    import Link from '#components/app/Link.svelte';
    import Subheader from '#components/app/Subheader.svelte';
    import TemplateInputsPanel from '#components/localization/TemplateInputsPanel.svelte';
    import { accessorToLocalePath } from '#components/localization/accessorToLocalePath.ts';
    import { getLocalizing } from '#components/project/Contexts.ts';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import Switch from '#components/widgets/Switch.svelte';
    import Note from '#components/widgets/Note.svelte';
    import { locales } from '#db/Database.ts';
    import {
        localeEdits,
        localeReviews,
    } from '#db/locales/LocalizationDexie.ts';
    import DefaultLocale from '#locale/DefaultLocale.ts';
    import { toLocaleString } from '#locale/LocaleText.ts';

    let localizing = getLocalizing();

    /** Collapsed by default: this panel sits above every page, and guidance can
     *  be several paragraphs long. */
    let guidanceExpanded = $state(false);

    /** The text a focused path resolves to, when it resolves to text: a path
     *  may name any place in the tree, and only a string (or a document's list
     *  of paragraphs) is something to show or edit. */
    function textAt(result: unknown): string | undefined {
        return typeof result === 'string'
            ? result
            : isStringArray(result)
              ? result.join('\n\n')
              : undefined;
    }

    /** The English reference text for whichever LocalizedText is currently being edited. */
    let focusedEnglishText = $derived.by(() => {
        const accessor = localizing.focused;
        if (!accessor) return undefined;
        return textAt(accessor(DefaultLocale));
    });

    /** Dotted path of the focused field, for the TemplateInputsPanel. */
    const focusedPath = $derived.by(() => {
        const accessor = localizing.focused;
        if (!accessor) return undefined;
        return accessorToLocalePath(accessor)?.toString();
    });

    /** The text currently being edited (for the panel to live-check refs). We
     *  resolve via the active locale so chip status reflects the translator's
     *  in-progress draft, not the English reference. */
    const focusedDraft = $derived.by(() => {
        const accessor = localizing.focused;
        if (!accessor) return '';
        return textAt(accessor($locales.getLocale())) ?? '';
    });

    /** Number of pending edits and approvals for the currently-active locale. Those made
     *  under other locales aren't counted here; submissions are one locale
     *  at a time. */
    const activeLocaleEditCount = $derived(
        [$localeEdits, $localeReviews].reduce(
            (count, each) =>
                count +
                (each.get(toLocaleString($locales.getLocale()))?.size ?? 0),
            0,
        ),
    );

    /** True when the active locale is the source locale (en-US). Its English
     *  reference would just duplicate the text being edited, so we hide it. */
    const editingSourceLocale = $derived(
        toLocaleString($locales.getLocale()) === toLocaleString(DefaultLocale),
    );
</script>

<div class="localizer-header">
    <div class="title">
        <Subheader text={(l) => l.ui.localize.header} />
        {#if activeLocaleEditCount > 0}
            <Note>{activeLocaleEditCount}</Note>
        {/if}
        <!-- Pinned to the right edge of the row via `margin-inline-start: auto`
             on the wrapper, so the link sits opposite the heading regardless
             of how the heading text reflows. -->
        <span class="workspace-link">
            <Link
                to="/localize"
                label={(l) => l.ui.page.localize.workspaceLink}
            />
        </span>
    </div>
    <MarkupHTMLView markup={(l) => l.ui.localize.description} />
    <MarkupHTMLView markup={(l) => l.ui.localize.drafts} />
    <div class="guidance">
        <div class="guidance-toggle">
            <Switch
                on={guidanceExpanded}
                toggle={(on) => (guidanceExpanded = on)}
                offLabel="📕"
                onLabel="📖"
                offTip={(l) => l.ui.localize.guidanceToggle.off}
                onTip={(l) => l.ui.localize.guidanceToggle.on}
                shortcut={undefined}
            /><LocalizedText path={(l) => l.ui.localize.guidance} />
        </div>
        {#if guidanceExpanded}
            <MarkupHTMLView
                markup={(l) => l.guidance}
                placeholder={(l) => l.ui.localize.guidanceEmpty}
            />
        {/if}
    </div>
</div>

{#if focusedEnglishText !== undefined}
    <TemplateInputsPanel
        path={focusedPath}
        text={focusedDraft}
        view={undefined}
        compact
    />
    {#if !editingSourceLocale}
        <div class="reference">
            <h3><LocalizedText path={(l) => l.ui.localize.reference} /></h3>
            <p>{focusedEnglishText}</p>
        </div>
    {/if}
{/if}

<style>
    .localizer-header {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-half);
    }

    .title {
        display: flex;
        flex-direction: row;
        align-items: baseline;
        gap: var(--wordplay-spacing);
        flex-wrap: wrap;
    }

    .workspace-link {
        margin-inline-start: auto;
        font-size: var(--wordplay-small-font-size);
        line-height: 1;
        cursor: pointer;
    }

    .reference {
        margin-block-start: var(--wordplay-spacing);
    }

    .guidance {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-half);
    }

    .guidance-toggle {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--wordplay-spacing-half);
    }

    h3 {
        font-size: min(4vw, 14pt);
        margin: 0 0 var(--wordplay-spacing) 0;
    }

    p {
        margin: 0;
    }
</style>
