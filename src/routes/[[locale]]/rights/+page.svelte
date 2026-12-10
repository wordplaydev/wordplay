<script lang="ts">
    import PageHeader from '#components/app/PageHeader.svelte';
    import Writing from '#components/app/Writing.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import Title from '#components/widgets/Title.svelte';
    import { locales } from '#db/Database.ts';
    import { withoutAnnotations } from '#locale/withoutAnnotations.ts';
</script>

<Title text={(l) => l.ui.page.rights.header} />

<Writing reading>
    <PageHeader
        header={(l) => l.ui.page.rights.header}
        description={(l) => l.ui.page.rights.content}
    />
    <ul>
        {#each Object.values($locales.getTextStructure((l) => l.moderation.flags)) as promise}
            <li
                ><MarkupHTMLView
                    inline
                    markup={withoutAnnotations(promise)}
                /></li
            >
        {/each}
    </ul>
    <MarkupHTMLView markup={(l) => l.ui.page.rights.responsibility} />
    <MarkupHTMLView markup={(l) => l.ui.page.rights.consequences} />
    <MarkupHTMLView markup={(l) => l.ui.page.rights.warnings} />
    <MarkupHTMLView markup={(l) => l.ui.page.rights.license} />
    <MarkupHTMLView markup={(l) => l.ui.page.rights.research} />
</Writing>
