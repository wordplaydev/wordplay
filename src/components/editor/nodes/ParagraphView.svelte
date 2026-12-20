<script lang="ts">
    import { getRoot } from '#components/project/Contexts.ts';
    import Doc from '#nodes/Doc.ts';
    import Markup from '#nodes/Markup.ts';
    import type Paragraph from '#nodes/Paragraph.ts';
    import NodeSequenceView from '#components/editor/nodes/NodeSequenceView.svelte';
    import { type Format } from '#components/editor/nodes/NodeView.svelte';

    interface Props {
        node: Paragraph;
        format: Format;
    }

    let { node, format }: Props = $props();

    // A comment's last paragraph has no "+" of its own: the comment's one "+"
    // (DocView) adds to it, and to the comment. Earlier paragraphs keep theirs.
    const root = getRoot();
    let merged = $derived.by(() => {
        const markup = root?.root?.getParent(node);
        return (
            markup instanceof Markup &&
            markup.paragraphs.at(-1) === node &&
            root?.root?.getParent(markup) instanceof Doc
        );
    });
</script>

<NodeSequenceView
    {node}
    field="segments"
    filtered={node.getNodeSegments()}
    empty="menu"
    add={!merged}
    wrap
    {format}
/>
