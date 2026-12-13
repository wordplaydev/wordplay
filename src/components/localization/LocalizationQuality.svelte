<script lang="ts">
    import Notice from '#components/app/Notice.svelte';
    import Button from '#components/widgets/Button.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import { getFunctionsInstance } from '#db/firebase.ts';
    import { locales } from '#db/Database.ts';
    import { toLocaleString } from '#locale/LocaleText.ts';
    import { withoutAnnotations } from '#locale/withoutAnnotations.ts';
    import type { Functions } from 'firebase/functions';
    import type {
        AnalyzeLocalizationInputs,
        AnalyzeLocalizationOutput,
        LiteralTermFinding,
    } from 'shared-types';

    /**
     * Per-string quality aids for a localization editor: a live, free glossary
     * heuristic that offers one-click `@term` fixes, and an on-demand AI
     * reading-level check. Reused by the in-context markup editor
     * ([MarkupHTMLView](src/components/concepts/MarkupHTMLView.svelte)) and the
     * [localization workspace](src/routes/[[locale]]/localize/+page.svelte).
     */
    let {
        text,
        localeKey,
        onfix,
    }: {
        /** The live draft being edited. */
        text: string;
        /** The string's locale path, for the reading-level call. */
        localeKey: string | undefined;
        /** Apply a suggestion (replace the draft with the symbolized text). */
        onfix: (suggestion: string) => void;
    } = $props();

    /** The active locale's glossary words and their other written forms
     *  (annotation-free), for the scan. */
    const glossaryWords = $derived(
        Object.entries($locales.getLocale().glossary)
            .map(([id, entry]) => ({
                id,
                word: withoutAnnotations(entry.word),
                forms: (entry.forms ?? [])
                    .map((form) => withoutAnnotations(form))
                    .filter((form) => form.length > 0),
            }))
            .filter((g) => g.word.length > 0),
    );

    let literalTerms = $state<LiteralTermFinding[]>([]);
    let readingLevel = $state<{ complex: boolean; note: string } | undefined>(
        undefined,
    );
    let checking = $state(false);

    // The Functions SDK loads lazily; resolve it into local reactive state so the
    // reading-level button below appears once it's ready. This authoring tool
    // isn't on the project-display path, so loading it here is fine.
    let functions = $state<Functions | undefined>(undefined);
    $effect(() => {
        void getFunctionsInstance().then((f) => (functions = f));
    });

    // Debounced glossary scan: ~0.8s after the contributor stops typing. The
    // scanner is imported on demand because it needs the markup splitter, which
    // would otherwise land on every page's import graph.
    $effect(() => {
        const draft = text;
        const words = glossaryWords;
        let cancelled = false;
        const timer = setTimeout(() => {
            void import('#locale/glossaryScan.ts').then(
                ({ default: scanLiteralGlossaryTerms }) => {
                    if (!cancelled)
                        literalTerms = scanLiteralGlossaryTerms(draft, words);
                },
            );
        }, 800);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    });

    // A reading-level result is only valid for the text it was computed from.
    $effect(() => {
        text;
        readingLevel = undefined;
    });

    /** On-demand reading-level check via the analyzeLocalization function. */
    async function checkReadingLevel() {
        if (functions === undefined) return;
        checking = true;
        try {
            const { httpsCallable } = await import('firebase/functions');
            const analyze = httpsCallable<
                AnalyzeLocalizationInputs,
                AnalyzeLocalizationOutput
            >(functions, 'analyzeLocalization');
            const result = (
                await analyze({
                    locale: toLocaleString($locales.getLocale()),
                    sourceLocale: 'en-US',
                    strings: [{ key: localeKey ?? '', text }],
                    glossary: [],
                    backTranslate: false,
                })
            ).data;
            const first = result?.[0];
            readingLevel =
                first !== undefined
                    ? { complex: first.complex, note: first.readingLevelNote }
                    : undefined;
        } catch {
            readingLevel = undefined;
        } finally {
            checking = false;
        }
    }
</script>

{#if literalTerms.length > 0}
    <Notice>
        <p>
            <LocalizedText
                path={(l) => l.ui.page.localize.literalTermsWarning}
            />
        </p>
        <div class="literal-terms">
            {#each literalTerms as finding (finding.id)}
                <button
                    type="button"
                    class="pill term-fix"
                    onclick={() => onfix(finding.suggestion)}
                    >{finding.term} → ${finding.id}</button
                >
            {/each}
        </div>
    </Notice>
{/if}
{#if readingLevel !== undefined}
    {@const rl = readingLevel}
    <Notice>
        {#if rl.complex}
            <!-- Lead with the model's specific WCAG plain-language note (which
                 principle to fix); fall back to the generic message if absent. -->
            {#if rl.note.length > 0}
                <p class="reading-note">{rl.note}</p>
            {:else}
                <p>
                    <LocalizedText
                        path={(l) => l.ui.page.localize.readingLevelComplex}
                    />
                </p>
            {/if}
        {:else}
            <p>
                <LocalizedText
                    path={(l) => l.ui.page.localize.readingLevelOk}
                />
            </p>
        {/if}
    </Notice>
{/if}
{#if functions !== undefined}
    <div class="quality-actions">
        <Button
            tip={(l) => l.ui.page.localize.checkReadingLevel}
            active={!checking && text.trim().length > 0}
            action={checkReadingLevel}
            label={(l) => l.ui.page.localize.checkReadingLevel}
            icon="📖"
            background
        />
    </div>
{/if}

<style>
    .literal-terms {
        display: flex;
        flex-wrap: wrap;
        gap: var(--wordplay-spacing-half);
        margin-block-start: var(--wordplay-spacing-half);
    }

    /* Inside a Notice the inherited color is --wordplay-background (the Notice
       inverts text on its colored ground), so set an explicit foreground/
       background pair to stay legible in both light and dark modes. */
    .term-fix {
        font-family: var(--wordplay-code-font);
        cursor: pointer;
    }

    .term-fix:hover {
        background: var(--wordplay-hover);
        /* Text and links on the gold, per --wordplay-hover-text in app.html:
           --wordplay-foreground is white in dark mode and measures 3.58:1 here,
           and the old --color-white link override measured 3.01:1 in light
           (#1216). The orange underline is what still marks a link. */
        color: var(--wordplay-hover-text);
        --wordplay-link-color: currentColor;
        --wordplay-link-underline-color: var(--color-orange);
    }

    .reading-note {
        margin-block-start: var(--wordplay-spacing-half);
        font-style: italic;
    }

    .quality-actions {
        margin-block-start: var(--wordplay-spacing-half);
    }
</style>
