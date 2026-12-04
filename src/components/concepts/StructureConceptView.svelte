<script lang="ts">
    import HeaderAndExplanation from '#components/app/HeaderAndExplanation.svelte';
    import type BindConcept from '#concepts/BindConcept.ts';
    import type StructureConcept from '#concepts/StructureConcept.ts';
    import { locales } from '#db/Database.ts';
    import { onMount } from 'svelte';
    import BindConceptView from '#components/concepts/BindConceptView.svelte';
    import ConceptPreview from '#components/concepts/ConceptPreview.svelte';
    import ConceptView from '#components/concepts/ConceptView.svelte';
    import Names from '#components/concepts/NamesView.svelte';

    interface Props {
        concept: StructureConcept;
        subconcept?: BindConcept | undefined;
    }

    let { concept, subconcept = undefined }: Props = $props();

    function showSubconcept(sub: BindConcept | undefined) {
        if (sub) {
            const inputIndex = concept.inputs.indexOf(sub);
            const propertyIndex = concept.properties.indexOf(sub);
            const staticIndex = concept.staticProperties.indexOf(sub);
            const [kind, index] =
                inputIndex >= 0
                    ? ['input', inputIndex]
                    : propertyIndex >= 0
                      ? ['property', propertyIndex + concept.inputs.length]
                      : staticIndex >= 0
                        ? ['static-property', staticIndex]
                        : [undefined, undefined];
            if (kind) {
                // We have to wait for a bit of animation.
                setTimeout(() =>
                    document
                        .getElementById(`${kind}-${index}`)
                        ?.scrollIntoView({ block: 'center' }),
                );
            }
        }
    }

    // Any time the subconcept changes, scroll to it.
    $effect(() => {
        if (subconcept) showSubconcept(subconcept);
    });

    // When we load, scroll to it.
    onMount(() => showSubconcept(subconcept));
</script>

<ConceptView {concept} variables={concept.definition.types}>
    <Names names={concept.getNames($locales, false)} />

    {#if concept.inter.length > 0}
        <HeaderAndExplanation text={(l) => l.ui.docs.header.interfaces} sub />
        {#each concept.inter as inter}
            <ConceptPreview
                concept={inter}
                node={inter.getRepresentation($locales, true)}
            />
        {/each}
    {/if}

    {#if concept.inputs.length > 0}
        <HeaderAndExplanation text={(l) => l.ui.docs.header.inputs} sub />
        {#each concept.inputs as bind, index}
            <div id="input-{index}" class:selected={bind === subconcept}>
                <BindConceptView concept={bind} />
            </div>
        {/each}
    {/if}

    {#if concept.properties.length > 0 || concept.staticProperties.length > 0}
        <HeaderAndExplanation text={(l) => l.ui.docs.header.properties} sub />
        {#each concept.properties as bind, index}
            <div
                id="property-{index + concept.inputs.length}"
                class:selected={bind === subconcept}
            >
                <BindConceptView concept={bind} />
            </div>
        {/each}
        {#each concept.staticProperties as bind, index}
            <div
                id="static-property-{index}"
                class:selected={bind === subconcept}
            >
                <BindConceptView concept={bind} />
            </div>
        {/each}
    {/if}

    {#if concept.functions.length > 0 || concept.staticFunctions.length > 0}
        <HeaderAndExplanation text={(l) => l.ui.docs.header.functions} sub />
        {#each concept.functions as fun}
            <ConceptPreview
                node={fun.getRepresentation($locales, true)}
                concept={fun}
            />
        {/each}
        {#each concept.staticFunctions as fun}
            <ConceptPreview
                node={fun.getRepresentation($locales, true)}
                concept={fun}
            />
        {/each}
    {/if}

    {#if concept.conversions.length > 0}
        <HeaderAndExplanation text={(l) => l.ui.docs.header.conversions} sub />
        {#each concept.conversions as conversion}
            <ConceptPreview
                node={conversion.getRepresentation()}
                concept={conversion}
            />
        {/each}
    {/if}
</ConceptView>

<style>
    .selected {
        background: var(--wordplay-hover);
        /* Keep nested links legible on the gold hover background (#1216) — but
           as currentColor, not a fixed value. This gold is never the background
           a link actually sits on: everything here is inside a Speech bubble,
           whose .message repaints --wordplay-background over it, leaving the
           gold only as a halo. A literal color kept inheriting past that
           repaint, and --color-white is #000000 in dark mode despite its name,
           so a doc link came out black on a black bubble while the prose beside
           it stayed white. currentColor follows whatever the bubble sets, so a
           link is legible wherever its prose is; the orange underline is what
           still marks it as a link. */
        --wordplay-link-color: currentColor;
        --wordplay-link-underline-color: var(--color-orange);
        border-radius: var(--wordplay-border-radius);
    }
</style>
